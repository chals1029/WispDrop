import { createRoot } from "react-dom/client";
import { useWispDropController } from "../src/application/useWispDropController";
import { createWispDropDependencies } from "../src/composition";

const dependencies = createWispDropDependencies();

function Fixture() {
  const c = useWispDropController(dependencies);
  return <main>
    <output data-testid="session">{c.session.status}</output>
    <output data-testid="route">{c.session.route}</output>
    <output data-testid="wasm">{c.telemetry.wasmStatus}</output>
    <output data-testid="verified-chunks">{c.telemetry.verifiedChunks}</output>
    <output data-testid="error">{c.actionError ?? c.session.error}</output>
    <a data-testid="pair-link" href={c.pairLink}>Pair link</a>
    <button onClick={c.useManual}>Use manual</button>
    <output data-testid="description">{c.session.manualDescription}</output>
    <label>Remote SDP <textarea onChange={event => { if (event.currentTarget.value) void c.applyManual(event.currentTarget.value); }} /></label>
    <label>File <input type="file" onChange={event => void c.queueFiles(event.currentTarget.files ?? [])} /></label>
    {c.transfers.map(item => <article key={item.id}>
      <span data-testid="transfer">{item.status}</span>
      <output data-testid="sha256">{item.sha256}</output>
      {item.status === "offered" && <button onClick={() => void c.acceptFile(item.id)}>Accept</button>}
      {item.stored?.kind === "download" && <button onClick={() => void c.saveFile(item.id)}>Save</button>}
    </article>)}
    <label>Text <textarea value={c.draft} onChange={event => c.setDraft(event.currentTarget.value)} /></label>
    <button onClick={() => void c.beamText()}>Beam text</button>
    {c.clipboardHistory.map(entry => <p key={entry.id} data-testid="clipboard" data-direction={entry.direction}>{entry.text}</p>)}
  </main>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
