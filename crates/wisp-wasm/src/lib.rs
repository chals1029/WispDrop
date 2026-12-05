use wasm_bindgen::prelude::*;
use wisp_core::{Frame, Kind, Session};

fn error(message: &str) -> JsValue {
    js_sys_error(message)
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = Error, js_namespace = globalThis)]
    fn js_sys_error(message: &str) -> JsValue;
}

fn bytes32(bytes: &[u8]) -> Result<&[u8; 32], JsValue> {
    bytes.try_into().map_err(|_| error("Expected 32 bytes"))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[wasm_bindgen]
pub struct WispFrame {
    frame: Frame,
    sending: bool,
}

#[wasm_bindgen]
impl WispFrame {
    #[wasm_bindgen(getter)]
    pub fn kind(&self) -> u8 {
        self.frame.kind as u8
    }
    #[wasm_bindgen(getter, js_name = streamId)]
    pub fn stream_id(&self) -> u32 {
        self.frame.stream
    }
    #[wasm_bindgen(getter)]
    pub fn bytes(&self) -> Vec<u8> {
        self.frame.bytes.clone()
    }
    #[wasm_bindgen(getter, js_name = plainBytes)]
    pub fn plain_bytes(&self) -> usize {
        self.frame.plain_bytes
    }
    #[wasm_bindgen(getter, js_name = wireBytes)]
    pub fn wire_bytes(&self) -> usize {
        self.frame.wire_bytes
    }
    #[wasm_bindgen(getter)]
    pub fn compressed(&self) -> bool {
        self.frame.compressed
    }
    #[wasm_bindgen(getter, js_name = sendNonce)]
    pub fn send_nonce(&self) -> Option<u64> {
        self.sending.then(|| self.nonce())
    }
    #[wasm_bindgen(getter, js_name = recvNonce)]
    pub fn recv_nonce(&self) -> Option<u64> {
        (!self.sending).then(|| self.nonce())
    }
    #[wasm_bindgen(getter, js_name = chunkSha256Hex)]
    pub fn chunk_sha256_hex(&self) -> String {
        hex(&self.frame.chunk_hash)
    }
    #[wasm_bindgen(getter, js_name = fileSha256Hex)]
    pub fn file_sha256_hex(&self) -> Option<String> {
        self.frame.file_hash.as_ref().map(|hash| hex(hash))
    }

    fn nonce(&self) -> u64 {
        u64::from_be_bytes(self.frame.nonce[4..].try_into().unwrap())
    }
}

fn result(frame: wisp_core::Result<Frame>, sending: bool) -> Result<WispFrame, JsValue> {
    frame
        .map(|frame| WispFrame { frame, sending })
        .map_err(error)
}

#[wasm_bindgen]
pub struct WispSession(Session);

#[wasm_bindgen]
impl WispSession {
    #[wasm_bindgen(constructor)]
    pub fn new(
        initiator: bool,
        room: &str,
        master: &[u8],
        offer_preface: &[u8],
        answer_preface: &[u8],
        offer_fingerprint: &[u8],
        answer_fingerprint: &[u8],
    ) -> Result<WispSession, JsValue> {
        Session::new(
            initiator,
            room,
            bytes32(master)?,
            [
                bytes32(offer_preface)?,
                bytes32(answer_preface)?,
                bytes32(offer_fingerprint)?,
                bytes32(answer_fingerprint)?,
            ],
        )
        .map(Self)
        .map_err(error)
    }
    pub fn ready(&mut self) -> Result<WispFrame, JsValue> {
        result(self.0.seal(Kind::Control, 0, &[1]), true)
    }
    pub fn meta(&mut self, size: u64, name: &str) -> Result<WispFrame, JsValue> {
        result(self.0.seal_meta(size, name), true)
    }
    pub fn chunk(&mut self, stream: u32, bytes: &[u8]) -> Result<WispFrame, JsValue> {
        result(self.0.seal(Kind::Chunk, stream, bytes), true)
    }
    pub fn eof(&mut self, stream: u32) -> Result<WispFrame, JsValue> {
        result(self.0.seal_digest(Kind::Eof, stream), true)
    }
    pub fn ack(&mut self, stream: u32) -> Result<WispFrame, JsValue> {
        result(self.0.seal_digest(Kind::Ack, stream), true)
    }
    pub fn credit(&mut self, stream: u32, count: u32) -> Result<WispFrame, JsValue> {
        result(self.0.seal_credit(stream, count), true)
    }
    pub fn text(&mut self, text: &str) -> Result<WispFrame, JsValue> {
        result(self.0.seal(Kind::Text, 0, text.as_bytes()), true)
    }
    pub fn open(&mut self, packet: &[u8]) -> Result<WispFrame, JsValue> {
        result(self.0.open(packet), false)
    }
}
