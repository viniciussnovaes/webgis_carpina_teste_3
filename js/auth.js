/* ══════════════════════════════════════════════════════════
   AUTENTICAÇÃO — compartilhado por index.html, login.html e admin.html
   Depende de: lib/supabase.js, js/config.js
   ══════════════════════════════════════════════════════════ */
(function(){
"use strict";

const C=window.WG_CONFIG||{};
const configurado=!!(C.SUPABASE_URL&&C.SUPABASE_ANON_KEY&&
  !/SEU-PROJETO|COLE-AQUI/.test(C.SUPABASE_URL+C.SUPABASE_ANON_KEY));

const sb=configurado?window.supabase.createClient(C.SUPABASE_URL,C.SUPABASE_ANON_KEY,{
  auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,flowType:'implicit'}
}):null;

/* Destinos permitidos após o login (evita redirecionamento aberto) */
const DESTINOS={index:'./index.html',admin:'./admin.html'};

function irParaLogin(volta,aviso){
  const q=new URLSearchParams();
  if(volta&&DESTINOS[volta]) q.set('volta',volta);
  if(aviso) q.set('aviso',aviso);
  const s=q.toString();
  location.replace('./login.html'+(s?'?'+s:''));
}

/* Consulta o perfil no servidor e registra o acesso */
async function carregarPerfil(){
  const {data,error}=await sb.rpc('registrar_acesso');
  if(error) throw error;
  return data;
}

let saindo=false;
async function sair(motivo,aviso){
  if(saindo) return; saindo=true;
  if(!sb) return irParaLogin(null,aviso);
  try{ await sb.rpc('registrar_saida',{p_motivo:motivo||'manual'}); }catch(e){}
  try{ await sb.auth.signOut(); }catch(e){}
  irParaLogin(null,aviso);
}

/* ── Encerramento por inatividade ── */
function vigiarInatividade(){
  const limite=(C.INATIVIDADE_MIN||30)*60000;
  let ultimo=Date.now();
  const marca=()=>{ultimo=Date.now();};
  ['pointerdown','keydown','wheel','touchstart','mousemove'].forEach(ev=>
    window.addEventListener(ev,marca,{passive:true}));
  setInterval(()=>{ if(Date.now()-ultimo>limite) sair('inatividade','inatividade'); },30000);
}

/* ── Revalidação periódica: bloqueio/recusa derruba a sessão aberta ── */
function revalidarPeriodicamente(id,admin){
  setInterval(async()=>{
    const {data,error}=await sb.from('perfis').select('status,papel').eq('id',id).maybeSingle();
    if(error) return;   // falha de rede: não derruba
    if(!data||data.status!=='aprovado'||(admin&&data.papel!=='admin')) sair('revogado','revogado');
  },(C.REVALIDAR_MIN||5)*60000);
}

/* Garante usuário logado e aprovado; retorna o perfil.
   opts.admin=true exige papel de administrador. */
async function exigirAcesso(opts){
  opts=opts||{};
  const volta=opts.admin?'admin':'index';
  if(!sb){ irParaLogin(volta,'config'); return new Promise(()=>{}); }
  const {data:{session}}=await sb.auth.getSession();
  if(!session){ irParaLogin(volta); return new Promise(()=>{}); }
  let perfil;
  try{ perfil=await carregarPerfil(); }
  catch(e){ console.error(e); await sair('erro_perfil','erro'); return new Promise(()=>{}); }
  if(perfil.status!=='aprovado'){ await sair('nao_aprovado',perfil.status); return new Promise(()=>{}); }
  if(opts.admin&&perfil.papel!=='admin'){ location.replace(DESTINOS.index); return new Promise(()=>{}); }
  sb.auth.onAuthStateChange(ev=>{ if(ev==='SIGNED_OUT'&&!saindo) irParaLogin(volta,'sessao'); });
  vigiarInatividade();
  revalidarPeriodicamente(perfil.id,!!opts.admin);
  document.documentElement.classList.add('wg-auth-ok');
  return perfil;
}

/* Baixa uma camada do bucket privado (o servidor confere se o usuário está aprovado) */
async function baixarCamada(arquivo){
  // O Storage guarda em cache a autorização por sessão+URL: sem o parâmetro único (?v=),
  // um usuário bloqueado com a sessão aberta continuaria baixando a camada.
  const {data:{session}}=await sb.auth.getSession();
  if(!session) throw new Error('sem sessão');
  const r=await fetch(C.SUPABASE_URL+'/storage/v1/object/'+(C.BUCKET||'camadas')+'/'+encodeURIComponent(arquivo)+
    '?v='+Date.now().toString(36)+Math.random().toString(36).slice(2),
    {headers:{apikey:C.SUPABASE_ANON_KEY,Authorization:'Bearer '+session.access_token},cache:'no-store'});
  if(!r.ok) throw new Error('HTTP '+r.status);
  return r.json();
}

window.WG={sb,configurado,DESTINOS,exigirAcesso,carregarPerfil,sair,baixarCamada,irParaLogin};
})();
