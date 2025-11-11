import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';

function RepoPicker() {
  const [loading, setLoading] = useState(true);
  const [repos, setRepos] = useState([]);
  const [selected, setSelected] = useState([]);
  const [msg, setMsg] = useState('');

  async function load() {
    setLoading(true);
    const r = await invoke('github.listRepos');
    setRepos(r.repos || []);
    setSelected(r.selected || []);
    setLoading(false);
  }
  useEffect(() => { load(); }, []);

  function toggle(id) {
    setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id]);
  }

  async function save() {
    setMsg('Saving…');
    await invoke('github_saveRepos', { repoIds: selected });
    setMsg(`Saved (${selected.length})`);
  }

  if (loading) return <div className="card">Loading repositories…</div>;
  if (!repos.length) return (
    <div className="card">
      No repositories visible for this installation.
      <div className="muted" style={{marginTop:8}}>
        Jeśli korzystasz z trybu „Only selected repositories”, wybierz repozytoria w GitHub → 
        <a href="#" onClick={(e)=>{e.preventDefault(); window.open('https://github.com/settings/installations','_blank')}}>Manage installation</a>
      </div>
    </div>
  );

  return (
    <div className="card">
      <div style={{fontWeight:600, marginBottom:8}}>Repositories</div>
      <div style={{maxHeight:280, overflow:'auto', border:'1px solid #eee', borderRadius:8, padding:8}}>
        {repos.map(r => (
          <label key={r.id} style={{display:'flex', alignItems:'center', gap:8, padding:'6px 4px'}}>
            <input type="checkbox"
                   checked={selected.includes(r.id)}
                   onChange={()=>toggle(r.id)} />
            <span style={{fontFamily:'ui-monospace, SFMono-Regular, monospace'}}>{r.full_name}</span>
            {r.private ? <span className="badge">private</span> : null}
          </label>
        ))}
      </div>
      <div className="row" style={{marginTop:12}}>
        <button onClick={save}>Save selection</button>
        <span className="muted" style={{marginLeft:8}}>{msg}</span>
      </div>
      <div className="muted" style={{marginTop:8}}>
        Przetwarzamy tylko eventy z repo zaznaczonych powyżej. Jeśli lista jest pusta — ignorujemy wszystkie repo.
      </div>
    </div>
  );
}

export default RepoPicker