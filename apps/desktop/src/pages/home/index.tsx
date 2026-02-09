export function HomePage() {
  return (
    <section className="page">
      <div className="hero">
        <span className="badge">Desktop pipeline</span>
        <h1 className="hero-title">
          Build, validate, and export .npy datasets.
        </h1>
        <p className="hero-copy">
          A fast desktop workspace for preparing NumPy arrays from folders, CSV
          files, or custom pipelines.
        </p>
      </div>

      <div className="grid">
        <div className="card">
          <h3>1. Source inputs</h3>
          <p>
            Point to directories, CSV files, or raw binary sources and inspect
            metadata.
          </p>
        </div>
        <div className="card">
          <h3>2. Shape & transform</h3>
          <p>
            Define dtype, shape, and normalization steps before writing the
            dataset.
          </p>
        </div>
        <div className="card">
          <h3>3. Export bundles</h3>
          <p>
            Generate .npy outputs with versioned manifests for reproducible
            runs.
          </p>
        </div>
      </div>

      <div className="cta">
        <button className="btn primary" type="button">
          Configure project
        </button>
        <button className="btn ghost" type="button">
          View sample workflow
        </button>
      </div>
    </section>
  );
}
