export default function Home() {
  return (
    <main className="page">
      <section className="card" aria-labelledby="welcome-title">
        <span className="eyebrow">LINE Official Account</span>
        <h1 id="welcome-title">Web Chat</h1>
        <p>Your chat workspace is ready to build.</p>
        <div className="status"><span className="status-dot" /> Frontend is running</div>
      </section>
    </main>
  );
}
