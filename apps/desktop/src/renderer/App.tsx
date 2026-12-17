import { HashRouter, Route, Routes } from "react-router-dom";
import { RootErrorBoundary } from "./components/ErrorBoundary";
import { EditorView } from "./features/editor/EditorView";
import { CommandProvider } from "./features/shell/CommandProvider";
import { Workbench } from "./features/shell/Workbench";
import { WelcomeScreen } from "./features/welcome/WelcomeScreen";

export function App() {
  return (
    <RootErrorBoundary>
      <HashRouter>
        <CommandProvider>
          <Routes>
            <Route element={<Workbench />}>
              <Route index element={<WelcomeScreen />} />
              <Route path="workspace" element={<EditorView />} />
            </Route>
          </Routes>
        </CommandProvider>
      </HashRouter>
    </RootErrorBoundary>
  );
}
