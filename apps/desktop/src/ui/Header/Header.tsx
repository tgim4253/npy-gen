import { useTheme } from "../../shared/hooks";

export function Header() {
  const { theme, toggleTheme } = useTheme();

  return (
    <header className="app-header">
      <div className="brand">
        <span className="brand-title">NPY Generator</span>
        <span className="brand-subtitle">Tauri + React baseline</span>
      </div>
      <button type="button" className="theme-toggle" onClick={toggleTheme}>
        {theme === "dark" ? "Light" : "Dark"} mode
      </button>
    </header>
  );
}
