// Pide a CodeRabbit una revisión por hora, siguiendo el orden de orden.json. No usa IA y no guarda estado:
// la hora del último pedido y los intentos se leen de los propios comentarios.
//   node cola.mjs          una pasada
//   node cola.mjs --seco   dice qué pediría, sin comentar
import { readFileSync } from 'node:fs';

const TOKEN = process.env.COLA_TOKEN || process.env.GITHUB_TOKEN;
// Sin la llave propia solo se puede leer.
const SECO = process.argv.includes('--seco') || process.env.SECO === 'true' || !process.env.COLA_TOKEN;
const { repos, orden } = JSON.parse(readFileSync(new URL('./orden.json', import.meta.url), 'utf8'));
const HORA = 61 * 60_000; // con 60 justos, CodeRabbit puede rechazar el pedido por segundos
const ESPERA_MAX = 6 * 60_000; // si falta poco, espera aquí; más gastaría los minutos gratis de un repositorio privado
const PEDIDO = /^@coderabbitai (full )?review\b/;
const esBot = (n) => /coderabbit/i.test(n.author?.login || '');

async function api(ruta, body) {
  const r = await fetch(`https://api.github.com${ruta}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    headers: { authorization: `Bearer ${TOKEN}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const j = await r.json();
  if (!r.ok || j.errors) throw new Error(`${r.status} ${j.message || j.errors?.[0]?.message || ''}`);
  return j;
}

async function leer(clave) {
  const [repo, n] = clave.split('#'), [owner, name] = repo.split('/');
  const query = `query($owner:String!,$name:String!,$n:Int!){repository(owner:$owner,name:$name){pullRequest(number:$n){state headRefOid
    commits(last:1){nodes{commit{committedDate}}} reviews(last:50){nodes{author{login} commit{oid}}}
    comments(last:100){nodes{author{login} body createdAt}}}}}`;
  const p = (await api('/graphql', { query, variables: { owner, name, n: Number(n) } })).data.repository.pullRequest;
  // Una revisión sin hallazgos no crea review: solo queda anotada en el comentario de resumen.
  const limpio = p.comments.nodes.some((c) => esBot(c) && c.body.includes(`"coveredCommitId":"${p.headRefOid}","kind":"reviewed"`));
  const desde = p.commits.nodes[0].commit.committedDate;
  return {
    abierto: p.state === 'OPEN', head: p.headRefOid.slice(0, 7),
    revisado: limpio || p.reviews.nodes.some((r) => esBot(r) && r.commit?.oid === p.headRefOid),
    intentos: p.comments.nodes.filter((c) => !esBot(c) && PEDIDO.test(c.body) && c.createdAt > desde).length,
  };
}

// Los PR nuevos entran solos, al final de la cola.
const abiertos = (await Promise.all(repos.map(async (r) => (await api(`/repos/${r}/pulls?state=open&per_page=100&sort=created&direction=desc`)).map((p) => ({ repo: r, n: p.number }))))).flat();
const tope = (r) => Math.max(0, ...orden.filter((c) => c.startsWith(`${r}#`)).map((c) => Number(c.split('#')[1])));
const nuevos = abiertos.filter((p) => p.n > tope(p.repo)).sort((a, b) => a.n - b.n).map((p) => `${p.repo}#${p.n}`);
const vivos = new Set(abiertos.map((p) => `${p.repo}#${p.n}`));
const cola = [...new Set([...orden.filter((c) => vivos.has(c)), ...nuevos])];

const recientes = (await Promise.all(repos.map((r) => api(`/repos/${r}/issues/comments?sort=created&direction=desc&per_page=100`)))).flat();
const ultimo = Math.max(0, ...recientes.filter((c) => PEDIDO.test(c.body)).map((c) => Date.parse(c.created_at)));

let turno = null, faltan = 0;
for (let i = 0; i < cola.length; i += 8) {
  const datos = await Promise.all(cola.slice(i, i + 8).map(async (c) => [c, await leer(c).catch((e) => ({ error: e.message }))]));
  for (const [c, d] of datos) {
    if (d.error) { console.log(`${c}: no se pudo leer (${d.error})`); continue; }
    if (!d.abierto || d.revisado) continue;
    faltan++;
    if (d.intentos >= 2) { console.log(`${c}: 2 pedidos sin respuesta en ${d.head}; se aparta hasta que cambie`); continue; }
    turno ??= { c, head: d.head };
  }
}
console.log(`${cola.length} PR en la cola, ${faltan} sin revisar`);
if (!turno) { console.log('Nada que pedir.'); process.exit(0); }

const falta = ultimo + HORA - Date.now();
if (SECO && process.env.COLA_TOKEN) {
  // Un comentario vacío siempre se rechaza: 422 si la llave puede comentar, 403 o 404 si no.
  const [r, n] = turno.c.split('#');
  const e = await api(`/repos/${r}/issues/${n}/comments`, { body: '' }).then(() => 'aceptado', (x) => x.message);
  console.log(`[seco] permiso para comentar en ${r}: ${e.startsWith('422') ? 'sí' : `no (${e})`}`);
}
if (SECO) { console.log(`[seco] sigue ${turno.c} (${turno.head})${falta > 0 ? `, en ${Math.ceil(falta / 60_000)} min` : ', ya'}`); process.exit(0); }
if (falta > ESPERA_MAX) { console.log(`${turno.c}: faltan ${Math.ceil(falta / 60_000)} min`); process.exit(0); }
if (falta > 0) await new Promise((ok) => setTimeout(ok, falta));
const [repo, n] = turno.c.split('#');
await api(`/repos/${repo}/issues/${n}/comments`, { body: `@coderabbitai review\n\nTurno horario de revisión: #${n}.` });
console.log(`${turno.c}: pedida la revisión de ${turno.head}`);
