/**
 * Stadioneditor-Prüfstand (nur Dev-Server): echter StadiumDesigner (3D-Modell, gleicher Bau wie im Spiel),
 * Speichern je Verein in localStorage statt Supabase (Speichern/Neuladen/zweiter Verein prüfbar).
 * URL: /e2e/stadium.html?club=a&cap=30000&att=21000
 */
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import '../src/index.css';
import { StadiumDesigner } from '../src/components/StadiumDesigner';
import type { StadiumDesign } from '../src/lib/matchClient';

const q = new URLSearchParams(location.search);
const club = q.get('club') ?? 'a';
const key = `fd-e2e-stadium-${club}`;
const load = (): { name: string; design: StadiumDesign } => {
  const raw = localStorage.getItem(key);
  return raw ? JSON.parse(raw) as { name: string; design: StadiumDesign } : { name: club === 'a' ? 'Arena am Fluss' : 'Waldstadion', design: q.get('d') ? JSON.parse(q.get('d')!) as StadiumDesign : { style: club === 'a' ? 'classic' : 'arena' } };
};

function App() {
  const [st, setSt] = useState(load);
  const colors: [string, string] = club === 'a' ? ['#c8102e', '#ffffff'] : ['#1d4ed8', '#facc15'];
  return (
    <MemoryRouter>
      <div className="mx-auto max-w-[1280px] p-4 text-cream">
        <StadiumDesigner name={st.name} capacity={Number(q.get('cap') ?? 30000)} attendance={q.get('att') ? Number(q.get('att')) : null} design={st.design} homeColors={colors}
          expansion={{ capacity: Number(q.get('cap') ?? 30000) + 5000, cost: 18500000 }}
          onSave={async (name, design) => {
            await new Promise((r) => setTimeout(r, 50));
            localStorage.setItem(key, JSON.stringify({ name, design }));
            setSt({ name, design });
          }} />
        <pre data-testid="stored" className="mt-2 whitespace-pre-wrap text-xs text-cream-dim">{localStorage.getItem(key) ?? ''}</pre>
      </div>
    </MemoryRouter>
  );
}
createRoot(document.getElementById('root')!).render(<App />);
