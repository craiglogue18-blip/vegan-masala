'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';

export default function NewRecipeForm() {
  const [revision, setRevision] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setError('');setRevision(null);
    try {
      const response = await fetch('/api/admin/publisher/catalogue', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Unable to load recipe storage');
      setRevision(data.revision);
    } catch { setError('Unable to load recipe storage. Retry before creating a recipe.'); }
  }
  useEffect(() => { void load(); }, []);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || revision === null) return;
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) || '').trim();
    const rows = (name: string) => text(name).split('\n').map(row => row.trim()).filter(Boolean);
    setBusy(true);setError('');
    try {
      const response = await fetch('/api/admin/publisher/catalogue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        action: 'create', slug: text('slug'), catalogueRevision: revision,
        metadata: { description: text('description'), prepMinutes: Number(fields.get('prepMinutes')), cookMinutes: Number(fields.get('cookMinutes')), servings: Number(fields.get('servings')) },
        content: { title: text('title'), ingredients: rows('ingredients'), instructions: rows('instructions'), image: '', video: '' },
      }), signal: AbortSignal.timeout(20000) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || 'Unable to create recipe');
      window.location.assign(`/admin/publisher?slug=${encodeURIComponent(data.slug)}`);
    } catch(e) { setError((e as Error).message);setBusy(false); }
  }
  const inputClass = 'mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3';
  return <main className="mx-auto max-w-3xl px-5 py-10">
    <Link href="/admin/publisher" className="underline">← Recipe Publisher</Link>
    <h1 className="mt-5 text-3xl font-bold">Add a recipe</h1>
    <p className="mt-3">Create a private draft, then add a photo or video in Recipe Publisher. Preview and publish it when you are ready for readers.</p>
    {error&&<p role="alert" className="mt-4 text-red-400">{error}</p>}
    {(revision===null||error)&&<button type="button" onClick={()=>void load()} className="mt-3 underline">Retry loading storage</button>}
    <form onSubmit={create} className="mt-7 space-y-5">
      <label className="block">Recipe title<input name="title" required maxLength={180} className={inputClass}/></label>
      <label className="block">Recipe URL name<input name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" maxLength={100} placeholder="my-new-curry" className={inputClass}/><small>Use lowercase letters, numbers and hyphens. This creates /recipes/your-name and cannot be changed later.</small></label>
      <label className="block">Description<textarea name="description" required maxLength={2000} rows={3} className={inputClass}/></label>
      <div className="grid grid-cols-3 gap-3">{[['prepMinutes','Prep minutes',0],['cookMinutes','Cook minutes',0],['servings','Servings',2]].map(([name,label,value])=><label key={name} className="block">{label}<input name={String(name)} type="number" min={name==='servings'?1:0} max={1440} step={1} required defaultValue={value} className={inputClass}/></label>)}</div>
      <label className="block">Ingredients<textarea name="ingredients" required rows={8} placeholder="One ingredient per line" className={inputClass}/></label>
      <label className="block">Method<textarea name="instructions" required rows={8} placeholder="One method step per line" className={inputClass}/></label>
      <button type="submit" disabled={busy||revision===null} className="rounded-lg bg-[var(--brand-red)] px-5 py-3 font-bold disabled:opacity-50">{busy?'Creating private draft…':'Create private draft'}</button>
    </form>
  </main>;
}
