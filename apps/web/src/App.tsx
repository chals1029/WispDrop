import { useWispDropController } from "./application/useWispDropController";
import { createWispDropDependencies } from "./composition";
import { WispDropApp } from "./ui/WispDropApp";

const dependencies = createWispDropDependencies();

export default function App() {
  const controller = useWispDropController(dependencies);
  return <WispDropApp controller={controller} />;
}
