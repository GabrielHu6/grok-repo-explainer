import { Explainer } from "./explainer";

export default function HomePage() {
  return (
    <main className="shell">
      <header className="masthead">
        <div>
          <div className="brand">
            <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="8" fill="currentColor" />
              <text
                x="16"
                y="22.5"
                textAnchor="middle"
                fill="var(--paper)"
                fontFamily="Georgia, 'Iowan Old Style', serif"
                fontSize="18"
              >
                G
              </text>
            </svg>
            <p className="product">grok-repo-explainer</p>
          </div>
          <h1>Read a repository before you clone it.</h1>
          <p className="lede">
            Paste a public GitHub URL. Grok reads the README, the file tree, and a bounded set of important files,
            then tells you what the project does and where to start.
          </p>
        </div>
        <p className="built-with">
          <span className="dot" aria-hidden="true" />
          Built with Grok
        </p>
      </header>
      <Explainer />
      <footer className="site-footer">
        <span>Public repositories only. The API key stays on the server.</span>
        <span>xAI API · github.com</span>
      </footer>
    </main>
  );
}
