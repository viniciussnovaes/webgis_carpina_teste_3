/* ══════════════════════════════════════════════════════════
   admin.html — lista de usuários / solicitações e auditoria
   As permissões são conferidas no servidor (funções admin_* do setup.sql);
   esta tela apenas exibe e dispara as ações.
   ══════════════════════════════════════════════════════════ */
(async function(){
"use strict";

const $=id=>document.getElementById(id);
const sb=WG.sb;
const eu=await WG.exigirAcesso({admin:true});
$('eu').textContent=eu.nome;
$('b-sair').addEventListener('click',()=>WG.sair('manual'));

let usuarios=[], filtro='pendente';

function esc(s){
  if(s===null||s===undefined) return '';
  return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
const fmt=new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short'});
const data=d=>d?fmt.format(new Date(d)):'—';
function toast(t){
  const el=document.createElement('div'); el.className='toast'; el.textContent=t;
  document.body.appendChild(el); setTimeout(()=>el.remove(),3500);
}

const STATUS={
  pendente:['fa-hourglass-half','Pendente'], aprovado:['fa-circle-check','Aprovado'],
  recusado:['fa-ban','Recusado'], bloqueado:['fa-lock','Bloqueado']
};
const badge=s=>'<span class="badge b-'+s+'"><i class="fa-solid '+STATUS[s][0]+'"></i> '+STATUS[s][1]+'</span>';

/* ── Ações disponíveis por status ── */
function acoes(u){
  if(u.id===eu.id) return '<span class="voce">(você)</span>';
  const b=(acao,cls,ic,txt)=>'<button class="act '+cls+'" type="button" data-acao="'+acao+'" data-id="'+u.id+'"><i class="fa-solid '+ic+'"></i> '+txt+'</button>';
  switch(u.status){
    case 'pendente':  return b('aprovado','ok','fa-check','Aprovar')+b('recusado','no','fa-xmark','Recusar');
    case 'recusado':  return b('aprovado','ok','fa-check','Aprovar');
    case 'bloqueado': return b('aprovado','ok','fa-unlock','Reativar');
    case 'aprovado':  return b('bloqueado','no','fa-lock','Bloquear')+
      (u.papel==='admin'?b('papel:usuario','','fa-user','Remover admin'):b('papel:admin','','fa-user-shield','Tornar admin'));
  }
  return '';
}

function render(){
  const cont={pendente:0,aprovado:0,recusado:0,bloqueado:0};
  usuarios.forEach(u=>cont[u.status]++);
  Object.keys(cont).forEach(k=>$('k-'+k).textContent=cont[k]);
  $('k-total').textContent=usuarios.length;
  document.title=(cont.pendente?'('+cont.pendente+') ':'')+'Usuários — WebGIS Carpina';
  document.querySelectorAll('.kpi').forEach(k=>k.setAttribute('aria-pressed',k.dataset.f===filtro));
  $('t-usuarios').textContent=filtro?STATUS[filtro][1]+'s':'Usuários e solicitações';

  const q=$('busca').value.trim().toLowerCase();
  const lista=usuarios.filter(u=>(!filtro||u.status===filtro)&&
    (!q||[u.nome,u.email,u.orgao,u.cargo,u.motivo].some(v=>v&&v.toLowerCase().includes(q))));
  $('v-usuarios').hidden=lista.length>0;
  $('tb-usuarios').innerHTML=lista.map(u=>'<tr>'+
    '<td><strong>'+esc(u.nome)+'</strong>'+(u.papel==='admin'?' <span class="badge b-admin"><i class="fa-solid fa-user-shield"></i> Admin</span>':'')+
      '<div class="sub">'+esc(u.email)+'</div>'+
      (u.email_confirmado?'':'<div class="sub" style="color:var(--warn)"><i class="fa-solid fa-envelope"></i> e-mail não confirmado</div>')+'</td>'+
    '<td>'+esc(u.orgao||'—')+'<div class="sub">'+esc(u.cargo||'')+'</div>'+(u.telefone?'<div class="sub"><i class="fa-solid fa-phone"></i> '+esc(u.telefone)+'</div>':'')+'</td>'+
    '<td class="motivo">'+esc(u.motivo||'—')+'</td>'+
    '<td>'+data(u.criado_em)+'</td>'+
    '<td>'+badge(u.status)+(u.decidido_em?'<div class="sub">'+data(u.decidido_em)+(u.decidido_por_email?' por '+esc(u.decidido_por_email):'')+'</div>':'')+'</td>'+
    '<td>'+data(u.ultimo_acesso)+'</td>'+
    '<td><div class="acts">'+acoes(u)+'</div></td>'+
  '</tr>').join('');
}

async function carregarUsuarios(){
  const {data:d,error}=await sb.rpc('admin_listar_usuarios');
  if(error){ console.error(error); toast('Erro ao carregar usuários.'); return; }
  usuarios=d||[];
  render();
}

const EVENTOS={
  solicitacao:'Solicitou acesso', acesso:'Acessou o sistema', acesso_negado:'Acesso negado',
  logout:'Saiu', status_aprovado:'Aprovou', status_recusado:'Recusou', status_bloqueado:'Bloqueou',
  status_pendente:'Voltou p/ pendente', papel_admin:'Tornou admin', papel_usuario:'Removeu admin'
};
const DETALHES={manual:'manual',inatividade:'por inatividade',revogado:'acesso revogado',nao_aprovado:'não aprovado',erro_perfil:'erro'};
async function carregarLog(){
  const {data:d,error}=await sb.from('log_acessos').select('criado_em,email,evento,detalhe')
    .order('criado_em',{ascending:false}).limit(200);
  if(error){ console.error(error); return; }
  $('v-log').hidden=d.length>0;
  $('tb-log').innerHTML=d.map(e=>'<tr><td>'+data(e.criado_em)+'</td><td>'+esc(e.email||'—')+'</td>'+
    '<td>'+esc(EVENTOS[e.evento]||e.evento)+'</td><td>'+esc(DETALHES[e.detalhe]||e.detalhe||'')+'</td></tr>').join('');
}

/* ── Executa ações ── */
$('tb-usuarios').addEventListener('click',async ev=>{
  const btn=ev.target.closest('button[data-acao]'); if(!btn) return;
  const u=usuarios.find(x=>x.id===btn.dataset.id); if(!u) return;
  const acao=btn.dataset.acao;
  const perguntas={
    aprovado:'Liberar o acesso de '+u.nome+' ('+u.email+')?',
    recusado:'Recusar a solicitação de '+u.nome+'?',
    bloqueado:'Bloquear '+u.nome+'? A sessão aberta será encerrada em poucos minutos e as camadas deixam de carregar imediatamente.',
    'papel:admin':'Tornar '+u.nome+' ADMINISTRADOR? Ele(a) poderá aprovar e bloquear usuários.',
    'papel:usuario':'Remover o papel de administrador de '+u.nome+'?'
  };
  if(!confirm(perguntas[acao])) return;
  btn.disabled=true;
  const {error}=acao.startsWith('papel:')
    ? await sb.rpc('admin_definir_papel',{p_usuario:u.id,p_papel:acao.slice(6)})
    : await sb.rpc('admin_definir_status',{p_usuario:u.id,p_status:acao});
  if(error){ btn.disabled=false; toast('Não foi possível concluir: '+error.message); return; }
  toast('Alteração salva.');
  await Promise.all([carregarUsuarios(),carregarLog()]);
});

$('kpis').addEventListener('click',ev=>{
  const k=ev.target.closest('.kpi'); if(!k) return;
  filtro=k.dataset.f; render();
});
$('busca').addEventListener('input',render);
$('b-atualizar').addEventListener('click',()=>Promise.all([carregarUsuarios(),carregarLog()]).then(()=>toast('Atualizado.')));

/* ── Exportação CSV (protegida contra injeção de fórmulas no Excel) ── */
$('b-csv').addEventListener('click',()=>{
  const cols=['nome','email','orgao','cargo','telefone','motivo','status','papel','criado_em','decidido_em','decidido_por_email','ultimo_acesso','email_confirmado'];
  const cel=v=>{ let s=v==null?'':String(v); if(/^[=+\-@\t\r]/.test(s)) s="'"+s; return '"'+s.replace(/"/g,'""')+'"'; };
  const csv='﻿'+cols.join(';')+'\n'+usuarios.map(u=>cols.map(c=>cel(u[c])).join(';')).join('\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  a.download='usuarios_webgis_'+new Date().toISOString().slice(0,10)+'.csv';
  a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});

await Promise.all([carregarUsuarios(),carregarLog()]);
if(!usuarios.some(u=>u.status==='pendente')){ filtro=''; render(); }
})();
