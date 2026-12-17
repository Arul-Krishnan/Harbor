export function App() {
  const notes = [
    { id: 1, body: "Ship Harbor locally." },
    { id: 2, body: "Keep models on this machine." },
  ];
  return (
    <main>
      <h1>Notes</h1>
      <ul>
        {notes.map((note) => (
          <li key={note.id}>{note.body}</li>
        ))}
      </ul>
    </main>
  );
}
