use super::*;

#[test]
fn rejected_outbound_transition_never_encrypts_or_advances_the_nonce() {
    let (mut left, mut right) = pair();
    let meta = left.seal_meta(1, "one-byte file").unwrap();
    assert_eq!(meta.nonce[4..], 1u64.to_be_bytes());
    deliver(&mut right, meta);

    let rejected = left.seal_with(Kind::Chunk, 1, b"x", |_, _, _, _| {
        panic!("encrypt was called before validating file credit")
    });
    assert_eq!(
        rejected.err(),
        Some("File chunk exceeds credit or follows EOF")
    );
    assert_eq!(left.send.seq, 2);

    deliver(&mut left, right.seal_credit(1, 0).unwrap());
    let failed = left.seal_with(Kind::Chunk, 1, b"x", |_, nonce, _, _| {
        assert_eq!(nonce[4..], 2u64.to_be_bytes());
        Err("simulated encryption failure")
    });
    assert_eq!(failed.err(), Some("simulated encryption failure"));
    let chunk = left.seal(Kind::Chunk, 1, b"x").unwrap();
    assert_eq!(chunk.nonce[4..], 2u64.to_be_bytes());
    deliver(&mut right, chunk);
    let eof = left.seal_digest(Kind::Eof, 1).unwrap();
    assert_eq!(eof.nonce[4..], 3u64.to_be_bytes());
    deliver(&mut right, eof);
}

const INPUTS: [&Hash; 4] = [&[1; 32], &[2; 32], &[3; 32], &[4; 32]];

fn session(initiator: bool) -> Session {
    Session::new(initiator, "ABC234", &[0; 32], INPUTS).unwrap()
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn pair() -> (Session, Session) {
    let (mut left, mut right) = (session(true), session(false));
    let offer = left.seal(Kind::Control, 0, &[1]).unwrap();
    let answer = right.seal(Kind::Control, 0, &[1]).unwrap();
    right.open(&offer.bytes).unwrap();
    left.open(&answer.bytes).unwrap();
    (left, right)
}

fn deliver(receiver: &mut Session, frame: Frame) -> Frame {
    let opened = receiver.open(&frame.bytes).unwrap();
    assert_eq!(opened.nonce, frame.nonce);
    assert_eq!(opened.chunk_hash, frame.chunk_hash);
    assert_eq!(opened.wire_bytes, frame.bytes.len());
    assert_eq!(opened.plain_bytes, opened.bytes.len());
    opened
}

fn authenticated_packet(
    sender: &Session,
    kind: Kind,
    stream: u32,
    flags: u8,
    plain_len: usize,
    hash: Hash,
    body: &[u8],
) -> Vec<u8> {
    let mut header = b"WISP\x01".to_vec();
    header.push(kind as u8);
    header.extend(stream.to_be_bytes());
    header.extend(sender.send.seq.to_be_bytes());
    header.push(flags);
    header.extend((plain_len as u32).to_be_bytes());
    header.extend(hash);
    let mut ciphertext = body.to_vec();
    let tag = sender
        .send
        .cipher
        .encrypt_in_place_detached(
            GenericArray::from_slice(&sender.send.nonce().unwrap()),
            &header,
            &mut ciphertext,
        )
        .unwrap();
    header.extend(ciphertext);
    header.extend(tag);
    header
}

#[test]
fn golden_ready_matches_exact_transcript_and_frames() {
    let (mut left, mut right) = (session(true), session(false));
    assert_eq!(
        hex(&transcript("ABC234", INPUTS)),
        "25e6a93634d2b4b49d3c837287a268e1d03ff34e6af3abb325678d9102070501"
    );
    let offer = left.seal(Kind::Control, 0, &[1]).unwrap();
    let answer = right.seal(Kind::Control, 0, &[1]).unwrap();
    assert_eq!(hex(&offer.nonce), "6f8139d20000000000000000");
    assert_eq!(hex(&answer.nonce), "ca2fab6a0000000000000000");
    assert_eq!(offer.bytes.len(), 72);
    assert_eq!(
        &offer.bytes[..23],
        b"WISP\x01\x06\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\0\x01"
    );
    assert_eq!(&offer.bytes[23..55], &Sha256::digest([1])[..]);
    assert_eq!(
        hex(&offer.bytes[55..]),
        "ca3a649d7692839e3972a18333818f7b6d"
    );
    assert_eq!(
        hex(&answer.bytes[55..]),
        "1be3ce5283b835e85cef662b820c6b38cf"
    );
    assert_eq!(deliver(&mut right, offer).bytes, [1]);
    assert_eq!(deliver(&mut left, answer).bytes, [1]);
}

#[test]
fn ready_gates_application_and_binds_both_master_and_fingerprints() {
    assert!(Session::new(true, "abc234", &[0; 32], INPUTS).is_err());
    let mut left = session(true);
    assert!(left.seal(Kind::Text, 0, b"early").is_err());
    let packet = left.seal(Kind::Control, 0, &[1]).unwrap().bytes;
    assert!(left.seal(Kind::Text, 0, b"early").is_err());
    for (key, inputs) in [
        ([7; 32], INPUTS),
        ([0; 32], [&[1; 32], &[2; 32], &[3; 32], &[9; 32]]),
    ] {
        let mut peer = Session::new(false, "ABC234", &key, inputs).unwrap();
        assert_eq!(
            peer.open(&packet).err(),
            Some("AES-GCM authentication failed")
        );
        assert_eq!(peer.receive.seq, 0);
    }
}

#[test]
fn header_ciphertext_tag_tampering_and_malformed_headers_never_advance_receive_counter() {
    let (mut left, mut right) = pair();
    let packet = left.seal(Kind::Text, 0, b"hello").unwrap().bytes;
    for offset in [0, 4, 5, 7, 17, 18, 22, 23, HEADER, packet.len() - 1] {
        let mut corrupt = packet.clone();
        corrupt[offset] ^= 128;
        assert!(right.open(&corrupt).is_err(), "offset {offset}");
    }
    assert!(right.open(&packet[..70]).is_err());
    assert_eq!(right.receive.seq, 1);
    assert_eq!(right.open(&packet).unwrap().bytes, b"hello");
    assert!(right.open(&packet).is_err());
}

#[test]
fn sequences_reject_gaps_and_stop_at_the_exact_cap() {
    let (mut left, mut right) = pair();
    let first = left.seal(Kind::Text, 0, b"").unwrap();
    let second = left.seal(Kind::Text, 0, b"two").unwrap();
    assert!(right.open(&second.bytes).is_err());
    deliver(&mut right, first);
    deliver(&mut right, second);
    left.send.seq = FRAME_CAP - 1;
    right.receive.seq = FRAME_CAP - 1;
    let last = left.seal(Kind::Text, 0, b"last").unwrap();
    let packet = last.bytes.clone();
    deliver(&mut right, last);
    assert!(left.seal(Kind::Text, 0, b"exhausted").is_err());
    assert!(right.open(&packet).is_err());
}

#[test]
fn grammar_rejects_invalid_meta_utf8_stream_and_control_without_consuming_sequence() {
    let (mut left, mut right) = pair();
    for (kind, id, bytes) in [
        (Kind::Text, 0, &[0xff][..]),
        (Kind::Text, 1, b"hi"),
        (Kind::Control, 0, &[1]),
        (Kind::Control, 0, &[0]),
        (Kind::Meta, 2, &[0; 11]),
        (Kind::Meta, 1, &[0; 11]),
    ] {
        assert!(left.seal(kind, id, bytes).is_err());
        let packet = authenticated_packet(
            &left,
            kind,
            id,
            0,
            bytes.len(),
            Sha256::digest(bytes).into(),
            bytes,
        );
        assert!(right.open(&packet).is_err());
    }
    assert!(left.seal_meta(0, "").is_err());
    assert!(left.seal_meta(0, &"é".repeat(128)).is_err());
    assert_eq!(
        deliver(
            &mut right,
            left.seal(Kind::Text, 0, "🌫️".as_bytes()).unwrap()
        )
        .bytes,
        "🌫️".as_bytes()
    );
}

#[test]
fn adaptive_compression_and_bounded_authenticated_decode() {
    let (mut left, mut right) = pair();
    deliver(&mut right, left.seal_meta(65_539, "data").unwrap());
    deliver(&mut left, right.seal_credit(1, 0).unwrap());
    for (body, len, flags, hash) in [
        (&[0xff, 0xff, 0xff, 0xff][..], 8, 1, [0; 32]),
        (&[8, 0, 0, 0, 0x10, 1][..], 8, 1, [0; 32]),
        (&[0; 12][..], 8, 0, [0; 32]),
        (&[0; 8][..], 8, 0, [0; 32]),
        (&[0; 8][..], 65_537, 1, [0; 32]),
    ] {
        let packet = authenticated_packet(&left, Kind::Chunk, 1, flags, len, hash, body);
        assert!(right.open(&packet).is_err());
    }
    let raw = left.seal(Kind::Chunk, 1, &[1, 2, 3]).unwrap();
    assert!(!raw.compressed);
    assert_eq!(deliver(&mut right, raw).bytes, [1, 2, 3]);
    let plain = vec![42; 65_536];
    let compressed = left.seal(Kind::Chunk, 1, &plain).unwrap();
    assert!(compressed.compressed);
    assert_eq!(
        compressed.wire_bytes,
        OVERHEAD + lz4_flex::block::compress_prepend_size(&plain).len()
    );
    assert_eq!(deliver(&mut right, compressed).bytes, plain);
}

#[test]
fn lz4_flag_matches_strict_threshold_including_exact_equality() {
    let (mut left, mut right) = pair();
    let cases: Vec<Vec<u8>> = (1..=100).map(|length| vec![0; length]).collect();
    deliver(
        &mut right,
        left.seal_meta(cases.iter().map(|x| x.len() as u64).sum(), "threshold")
            .unwrap(),
    );
    let mut equal = false;
    for (index, bytes) in cases.iter().enumerate() {
        if index % 16 == 0 {
            deliver(&mut left, right.seal_credit(1, index as u32).unwrap());
        }
        let compressed_len = lz4_flex::block::compress_prepend_size(bytes).len();
        let frame = left.seal(Kind::Chunk, 1, bytes).unwrap();
        equal |= compressed_len * 100 == bytes.len() * 95;
        assert_eq!(frame.compressed, compressed_len * 100 < bytes.len() * 95);
        deliver(&mut right, frame);
    }
    // A 20-byte block with a 19-byte encoded payload is exactly 95%.
    let fixture = (1..=20)
        .map(|distinct| {
            (0..20)
                .map(|index| (index % distinct) as u8)
                .collect::<Vec<_>>()
        })
        .find(|bytes| lz4_flex::block::compress_prepend_size(bytes).len() == 19);
    if !equal {
        let bytes = fixture.expect("fixture at exact 95% boundary");
        let eof = left.seal_digest(Kind::Eof, 1).unwrap();
        deliver(&mut right, eof);
        deliver(&mut left, right.seal_digest(Kind::Ack, 1).unwrap());
        deliver(&mut right, left.seal_meta(20, "equal").unwrap());
        deliver(&mut left, right.seal_credit(3, 0).unwrap());
        assert!(!left.seal(Kind::Chunk, 3, &bytes).unwrap().compressed);
    }
}

#[test]
fn streams_are_directional_credit_gated_verified_and_retired_only_after_ack() {
    let (mut left, mut right) = pair();
    assert_eq!(
        deliver(&mut right, left.seal_meta(17, "left").unwrap()).stream,
        1
    );
    assert_eq!(
        deliver(&mut left, right.seal_meta(0, "right").unwrap()).stream,
        2
    );
    assert!(left.seal_meta(0, "duplicate").is_err());
    assert!(left.seal(Kind::Chunk, 1, b"1").is_err());
    assert!(right.seal_digest(Kind::Eof, 2).is_err());
    assert!(right.seal_credit(1, 16).is_err());
    deliver(&mut right, left.seal_credit(2, 0).unwrap());
    deliver(&mut left, right.seal_credit(1, 0).unwrap());
    assert!(right.seal_credit(1, 0).is_err());
    assert!(right.seal_digest(Kind::Ack, 1).is_err());
    let empty_eof = deliver(&mut left, right.seal_digest(Kind::Eof, 2).unwrap());
    assert_eq!(empty_eof.file_hash.unwrap(), Hash::from(Sha256::digest([])));
    deliver(&mut right, left.seal_digest(Kind::Ack, 2).unwrap());
    for _ in 0..16 {
        deliver(&mut right, left.seal(Kind::Chunk, 1, b"a").unwrap());
    }
    assert!(left.seal(Kind::Chunk, 1, b"a").is_err());
    assert!(left.seal_digest(Kind::Eof, 1).is_err());
    deliver(&mut left, right.seal_credit(1, 16).unwrap());
    assert!(left.seal(Kind::Chunk, 1, b"ab").is_err());
    deliver(&mut right, left.seal(Kind::Chunk, 1, b"b").unwrap());
    assert!(left.seal(Kind::Eof, 1, &[0; 32]).is_err());
    let bad = authenticated_packet(
        &left,
        Kind::Eof,
        1,
        0,
        32,
        Sha256::digest([0; 32]).into(),
        &[0; 32],
    );
    assert_eq!(right.open(&bad).err(), Some("File SHA-256 mismatch"));
    let eof = deliver(&mut right, left.seal_digest(Kind::Eof, 1).unwrap());
    assert_eq!(
        eof.file_hash.unwrap(),
        Hash::from(Sha256::digest(b"aaaaaaaaaaaaaaaab"))
    );
    assert!(right.seal(Kind::Ack, 1, &[0; 32]).is_err());
    assert!(left.seal_meta(0, "unconfirmed").is_err());
    deliver(&mut left, right.seal_digest(Kind::Ack, 1).unwrap());
    assert_eq!(
        deliver(&mut right, left.seal_meta(0, "next").unwrap()).stream,
        3
    );
    assert_eq!(
        deliver(&mut left, right.seal_meta(0, "next").unwrap()).stream,
        4
    );
}
