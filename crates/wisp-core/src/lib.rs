use aes_gcm::{
    Aes256Gcm, KeyInit,
    aead::{AeadInPlace, generic_array::GenericArray},
};
use hkdf::Hkdf;
use sha2::{Digest, Sha256};

pub const HEADER: usize = 55;
pub const OVERHEAD: usize = 71;
pub const MAX_PLAIN: usize = 65_536;
const FRAME_CAP: u64 = 1 << 20;
const WINDOW: u32 = 16;

type Hash = [u8; 32];
pub type Result<T> = std::result::Result<T, &'static str>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Kind {
    Meta = 1,
    Chunk,
    Eof,
    Text,
    Ack,
    Control,
}

impl TryFrom<u8> for Kind {
    type Error = &'static str;
    fn try_from(value: u8) -> Result<Self> {
        match value {
            1 => Ok(Self::Meta),
            2 => Ok(Self::Chunk),
            3 => Ok(Self::Eof),
            4 => Ok(Self::Text),
            5 => Ok(Self::Ack),
            6 => Ok(Self::Control),
            _ => Err("Unknown frame type"),
        }
    }
}

impl Kind {
    fn valid_len(self, len: usize) -> bool {
        match self {
            Self::Meta => (11..=265).contains(&len),
            Self::Chunk => (1..=MAX_PLAIN).contains(&len),
            Self::Text => len <= MAX_PLAIN,
            Self::Eof | Self::Ack => len == 32,
            Self::Control => len == 1 || len == 5,
        }
    }
}

pub struct Frame {
    pub kind: Kind,
    pub stream: u32,
    pub bytes: Vec<u8>,
    pub plain_bytes: usize,
    pub wire_bytes: usize,
    pub compressed: bool,
    pub nonce: [u8; 12],
    pub chunk_hash: Hash,
    pub file_hash: Option<Hash>,
}

struct Direction {
    cipher: Aes256Gcm,
    prefix: [u8; 4],
    seq: u64,
}

impl Direction {
    fn new(hkdf: &Hkdf<Sha256>, initiator: bool) -> Self {
        let mut material = [0; 36];
        let label: &[u8] = if initiator {
            b"WispDrop/v1/initiator->responder"
        } else {
            b"WispDrop/v1/responder->initiator"
        };
        hkdf.expand(label, &mut material)
            .expect("fixed valid HKDF length");
        let cipher = Aes256Gcm::new(GenericArray::from_slice(&material[..32]));
        let mut prefix: [u8; 4] = material[32..].try_into().unwrap();
        prefix[0] = (prefix[0] & 127) | if initiator { 0 } else { 128 };
        Self {
            cipher,
            prefix,
            seq: 0,
        }
    }

    fn nonce(&self) -> Result<[u8; 12]> {
        if self.seq >= FRAME_CAP {
            return Err("Session nonce limit reached");
        }
        let mut nonce = [0; 12];
        nonce[..4].copy_from_slice(&self.prefix);
        nonce[4..].copy_from_slice(&self.seq.to_be_bytes());
        Ok(nonce)
    }
}

fn transcript(room: &str, inputs: [&Hash; 4]) -> Hash {
    let mut hash = Sha256::new();
    hash.update(b"WispDrop/v1/transcript");
    hash.update(room.as_bytes());
    for input in inputs {
        hash.update(input);
    }
    hash.finalize().into()
}

#[derive(Clone)]
struct File {
    id: u32,
    remaining: u64,
    chunks: u32,
    credit: Option<u32>,
    hash: Sha256,
    digest: Option<Hash>,
}

#[derive(Clone, Default)]
struct Files {
    next: u32,
    active: Option<File>,
}

impl Files {
    fn get_mut(&mut self, id: u32) -> Result<&mut File> {
        self.active
            .as_mut()
            .filter(|f| f.id == id)
            .ok_or("Unknown file stream")
    }

    fn digest(&self, id: u32, eof: bool) -> Result<Hash> {
        let file = self
            .active
            .as_ref()
            .filter(|f| f.id == id)
            .ok_or("Unknown file stream")?;
        if eof {
            return Ok(file.hash.clone().finalize().into());
        }
        file.digest.ok_or("File EOF has not been verified")
    }

    fn meta(&mut self, id: u32, bytes: &[u8]) -> Result<()> {
        if self.active.is_some() || id == 0 || id != self.next {
            return Err("Invalid file stream allocation");
        }
        let size = u64::from_be_bytes(bytes[..8].try_into().unwrap());
        let name_len = usize::from(u16::from_be_bytes(bytes[8..10].try_into().unwrap()));
        if name_len != bytes.len() - 10 || std::str::from_utf8(&bytes[10..]).is_err() {
            return Err("Invalid file name");
        }
        self.active = Some(File {
            id,
            remaining: size,
            chunks: 0,
            credit: None,
            hash: Sha256::new(),
            digest: None,
        });
        self.next = id.checked_add(2).unwrap_or(0);
        Ok(())
    }

    fn credit(&mut self, id: u32, count: u32) -> Result<()> {
        let file = self.get_mut(id)?;
        let expected = file.credit.map_or(0, |previous| previous + WINDOW);
        if count != expected || count > file.chunks {
            return Err("Invalid file credit");
        }
        file.credit = Some(count);
        Ok(())
    }

    fn chunk(&mut self, id: u32, bytes: &[u8]) -> Result<()> {
        let file = self.get_mut(id)?;
        if file.digest.is_some() || file.credit.is_none_or(|c| file.chunks >= c + WINDOW) {
            return Err("File chunk exceeds credit or follows EOF");
        }
        file.remaining = file
            .remaining
            .checked_sub(bytes.len() as u64)
            .ok_or("File exceeds declared size")?;
        file.hash.update(bytes);
        file.chunks += 1;
        Ok(())
    }

    fn eof(&mut self, id: u32, bytes: &[u8]) -> Result<Hash> {
        let file = self.get_mut(id)?;
        if file.remaining != 0 || file.credit.is_none() || file.digest.is_some() {
            return Err("Unexpected file EOF");
        }
        let digest: Hash = file.hash.clone().finalize().into();
        if bytes != digest {
            return Err("File SHA-256 mismatch");
        }
        file.digest = Some(digest);
        Ok(digest)
    }

    fn ack(&mut self, id: u32, bytes: &[u8]) -> Result<Hash> {
        let digest = self.digest(id, false)?;
        if bytes != digest {
            return Err("ACK SHA-256 mismatch");
        }
        self.active = None;
        Ok(digest)
    }
}

#[derive(Clone)]
struct Transfers {
    outbound: Files,
    inbound: Files,
}

pub struct Session {
    send: Direction,
    receive: Direction,
    transfers: Transfers,
}

impl Session {
    pub fn new(initiator: bool, room: &str, master: &Hash, inputs: [&Hash; 4]) -> Result<Self> {
        if room.len() != 6
            || !room
                .bytes()
                .all(|b| b.is_ascii_uppercase() || (b'2'..=b'7').contains(&b))
        {
            return Err("Invalid room");
        }
        let salt = transcript(room, inputs);
        let hkdf = Hkdf::<Sha256>::new(Some(&salt), master);
        Ok(Self {
            send: Direction::new(&hkdf, initiator),
            receive: Direction::new(&hkdf, !initiator),
            transfers: Transfers {
                outbound: Files {
                    next: if initiator { 1 } else { 2 },
                    ..Files::default()
                },
                inbound: Files {
                    next: if initiator { 2 } else { 1 },
                    ..Files::default()
                },
            },
        })
    }

    pub fn seal_meta(&mut self, size: u64, name: &str) -> Result<Frame> {
        if !(1..=255).contains(&name.len()) {
            return Err("Invalid file name length");
        }
        let mut bytes = Vec::with_capacity(10 + name.len());
        bytes.extend(size.to_be_bytes());
        bytes.extend((name.len() as u16).to_be_bytes());
        bytes.extend(name.as_bytes());
        self.seal(Kind::Meta, self.transfers.outbound.next, &bytes)
    }

    pub fn seal_digest(&mut self, kind: Kind, stream: u32) -> Result<Frame> {
        let digest = match kind {
            Kind::Eof => self.transfers.outbound.digest(stream, true)?,
            Kind::Ack => self.transfers.inbound.digest(stream, false)?,
            _ => return Err("Expected EOF or ACK"),
        };
        self.seal(kind, stream, &digest)
    }

    pub fn seal_credit(&mut self, stream: u32, count: u32) -> Result<Frame> {
        let mut bytes = [2; 5];
        bytes[1..].copy_from_slice(&count.to_be_bytes());
        self.seal(Kind::Control, stream, &bytes)
    }

    pub fn seal(&mut self, kind: Kind, stream: u32, plain: &[u8]) -> Result<Frame> {
        self.seal_with(kind, stream, plain, |cipher, nonce, header, body| {
            cipher
                .encrypt_in_place_detached(GenericArray::from_slice(nonce), header, body)
                .map_err(|_| "AES-GCM seal failed")
        })
    }

    fn seal_with(
        &mut self,
        kind: Kind,
        stream: u32,
        plain: &[u8],
        encrypt: impl FnOnce(&Aes256Gcm, &[u8; 12], &[u8], &mut [u8]) -> Result<aes_gcm::Tag>,
    ) -> Result<Frame> {
        if !kind.valid_len(plain.len()) {
            return Err("Invalid plaintext length");
        }
        let nonce = self.send.nonce()?;
        let mut transfers = self.transfers.clone();
        let file_hash =
            transfers.apply(true, self.send.seq, self.receive.seq, kind, stream, plain)?;
        let chunk_hash: Hash = Sha256::digest(plain).into();
        let compressed_bytes = if kind == Kind::Chunk {
            lz4_flex::block::compress_prepend_size(plain)
        } else {
            Vec::new()
        };
        let compressed = kind == Kind::Chunk && compressed_bytes.len() * 100 < plain.len() * 95;
        let mut body = if compressed {
            compressed_bytes
        } else {
            plain.to_vec()
        };
        let mut packet = Vec::with_capacity(OVERHEAD + body.len());
        packet.extend(b"WISP");
        packet.extend([1, kind as u8]);
        packet.extend(stream.to_be_bytes());
        packet.extend(self.send.seq.to_be_bytes());
        packet.push(u8::from(compressed));
        packet.extend((plain.len() as u32).to_be_bytes());
        packet.extend(chunk_hash);
        let tag = encrypt(&self.send.cipher, &nonce, &packet, &mut body)?;
        packet.extend(body);
        packet.extend(tag);
        self.transfers = transfers;
        self.send.seq += 1;
        Ok(Frame {
            kind,
            stream,
            wire_bytes: packet.len(),
            bytes: packet,
            plain_bytes: plain.len(),
            compressed,
            nonce,
            chunk_hash,
            file_hash,
        })
    }

    pub fn open(&mut self, packet: &[u8]) -> Result<Frame> {
        if !(OVERHEAD..=OVERHEAD + MAX_PLAIN).contains(&packet.len()) || &packet[..5] != b"WISP\x01"
        {
            return Err("Invalid frame header or bounds");
        }
        let kind = Kind::try_from(packet[5])?;
        let stream = u32::from_be_bytes(packet[6..10].try_into().unwrap());
        let seq = u64::from_be_bytes(packet[10..18].try_into().unwrap());
        if seq != self.receive.seq {
            return Err("Unexpected frame sequence");
        }
        let nonce = self.receive.nonce()?;
        let len = u32::from_be_bytes(packet[19..23].try_into().unwrap()) as usize;
        let compressed = match packet[18] {
            0 => false,
            1 if kind == Kind::Chunk => true,
            _ => return Err("Invalid frame flags"),
        };
        if !kind.valid_len(len) {
            return Err("Invalid plaintext length");
        }
        let (ciphertext, tag) = packet[HEADER..].split_at(packet.len() - OVERHEAD);
        let mut plain = ciphertext.to_vec();
        self.receive
            .cipher
            .decrypt_in_place_detached(
                GenericArray::from_slice(&nonce),
                &packet[..HEADER],
                &mut plain,
                GenericArray::from_slice(tag),
            )
            .map_err(|_| "AES-GCM authentication failed")?;
        if compressed {
            if plain.get(..4) != Some(&(len as u32).to_le_bytes()) {
                return Err("Invalid LZ4 size prefix");
            }
            let mut decoded = vec![0; len];
            if lz4_flex::block::decompress_into(&plain[4..], &mut decoded).ok() != Some(len) {
                return Err("Invalid LZ4 block");
            }
            plain = decoded;
        }
        if plain.len() != len {
            return Err("Invalid decoded length");
        }
        let chunk_hash: Hash = Sha256::digest(&plain).into();
        if packet[23..HEADER] != chunk_hash {
            return Err("Chunk SHA-256 mismatch");
        }
        let file_hash =
            self.transfers
                .apply(false, self.receive.seq, self.send.seq, kind, stream, &plain)?;
        self.receive.seq += 1;
        Ok(Frame {
            kind,
            stream,
            bytes: plain,
            plain_bytes: len,
            wire_bytes: packet.len(),
            compressed,
            nonce,
            chunk_hash,
            file_hash,
        })
    }
}

impl Transfers {
    fn apply(
        &mut self,
        sending: bool,
        seq: u64,
        peer_seq: u64,
        kind: Kind,
        stream: u32,
        bytes: &[u8],
    ) -> Result<Option<Hash>> {
        if seq == 0 {
            return if kind == Kind::Control && stream == 0 && bytes == [1] {
                Ok(None)
            } else {
                Err("First frame must be READY")
            };
        }
        if peer_seq == 0 {
            return Err("Session READY is incomplete");
        }
        let (origin, opposite) = if sending {
            (&mut self.outbound, &mut self.inbound)
        } else {
            (&mut self.inbound, &mut self.outbound)
        };
        match kind {
            Kind::Meta => origin.meta(stream, bytes)?,
            Kind::Chunk => origin.chunk(stream, bytes)?,
            Kind::Eof => return origin.eof(stream, bytes).map(Some),
            Kind::Ack => return opposite.ack(stream, bytes).map(Some),
            Kind::Control if bytes.len() == 5 && bytes[0] == 2 => {
                opposite.credit(stream, u32::from_be_bytes(bytes[1..].try_into().unwrap()))?
            }
            Kind::Text if stream == 0 && std::str::from_utf8(bytes).is_ok() => {}
            _ => return Err("Invalid frame payload or stream"),
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests;
