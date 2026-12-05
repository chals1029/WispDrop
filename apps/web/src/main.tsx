import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import "./ui/styles/tokens.css";
import "./ui/styles/mobile-native.css";

createRoot(document.getElementById("root")!).render(<App />);
