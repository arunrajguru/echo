import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import { PrivyAuthRoot } from "./components/PrivyAuthRoot.jsx";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <PrivyAuthRoot>
      <App />
    </PrivyAuthRoot>
  </React.StrictMode>
);
