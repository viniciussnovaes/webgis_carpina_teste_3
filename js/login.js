/* ══════════════════════════════════════════════════════════
   login.html — entrar, solicitar acesso, recuperar senha
   ══════════════════════════════════════════════════════════ */
(function(){
"use strict";

const $=id=>document.getElementById(id);
const sb=WG.sb;
const params=new URLSearchParams(location.search);
const volta=WG.DESTINOS[params.get('volta')]?params.get('volta'):'index';
const URL_LOGIN=location.origin+location.pathname;   // destino dos links enviados por e-mail

const ICONES={ok:'fa-circle-check',warn:'fa-triangle-exclamation',err:'fa-circle-xmark',info:'fa-circle-info'};
function msg(alvo,tipo,texto){
  const el=$(alvo);
  if(!texto){el.hidden=true;return;}
  el.className='msg '+tipo;
  el.innerHTML='<i class="fa-solid '+ICONES[tipo]+'"></i><span></span>';
  el.querySelector('span').textContent=texto;
  el.hidden=false;
}

const AVISOS={
  inatividade:['info','Sua sessão foi encerrada por inatividade. Entre novamente.'],
  sessao:['info','Sua sessão foi encerrada. Entre novamente.'],
  revogado:['warn','Seu acesso foi alterado por um administrador. Se precisar, entre em contato.'],
  pendente:['warn','Sua solicitação ainda está aguardando aprovação do administrador.'],
  recusado:['err','Sua solicitação de acesso foi recusada. Procure o setor responsável.'],
  bloqueado:['err','Seu acesso está bloqueado. Procure o administrador do sistema.'],
  erro:['err','Não foi possível verificar seu acesso. Tente novamente.'],
  config:['err','Sistema ainda não configurado: preencha SUPABASE_URL e SUPABASE_ANON_KEY em js/config.js.']
};
function avisoStatus(alvo,status){ const a=AVISOS[status]||AVISOS.erro; msg(alvo,a[0],a[1]); }

/* ── Navegação entre formulários ── */
const FORMS=['f-entrar','f-solicitar','f-esqueci','f-nova'];
function mostrar(id){
  FORMS.forEach(f=>{$(f).hidden=f!==id;});
  $('tabs').hidden=(id==='f-esqueci'||id==='f-nova');
  $('tab-entrar').setAttribute('aria-selected',id==='f-entrar');
  $('tab-solicitar').setAttribute('aria-selected',id==='f-solicitar');
  const first=$(id).querySelector('input');
  if(first) first.focus();
}
$('tab-entrar').addEventListener('click',()=>mostrar('f-entrar'));
$('tab-solicitar').addEventListener('click',()=>mostrar('f-solicitar'));
$('l-esqueci').addEventListener('click',()=>{ $('r-email').value=$('e-email').value; mostrar('f-esqueci'); });
$('l-voltar').addEventListener('click',()=>mostrar('f-entrar'));

document.querySelectorAll('.ver-senha').forEach(b=>b.addEventListener('click',()=>{
  const inp=b.previousElementSibling, ver=inp.type==='password';
  inp.type=ver?'text':'password';
  b.innerHTML='<i class="fa-solid '+(ver?'fa-eye-slash':'fa-eye')+'"></i>';
  b.setAttribute('aria-label',ver?'Ocultar senha':'Mostrar senha');
}));

/* ── Política de senha ── */
function problemaSenha(s){
  if(s.length<10) return 'A senha precisa ter pelo menos 10 caracteres.';
  if(!/[a-z]/.test(s)||!/[A-Z]/.test(s)||!/\d/.test(s)) return 'A senha precisa ter letras maiúsculas, minúsculas e números.';
  return null;
}
function medidor(inp,barra){
  inp.addEventListener('input',()=>{
    const s=inp.value;
    let p=0; if(s.length>=10)p++; if(s.length>=14)p++;
    if(/[a-z]/.test(s)&&/[A-Z]/.test(s))p++; if(/\d/.test(s))p++; if(/[^A-Za-z0-9]/.test(s))p++;
    const cores=['#B3261E','#B3261E','#D97706','#CA8A04','#16A34A','#15803D'];
    $(barra).style.width=(p/5*100)+'%'; $(barra).style.background=cores[p];
  });
}
medidor($('s-senha'),'s-forca');
medidor($('n-senha'),'n-forca');

function ocupado(btn,on){ btn.disabled=on; }

/* Sem configuração: avisa e trava os formulários */
if(!WG.configurado){
  avisoStatus('m-entrar','config');
  document.querySelectorAll('form button[type=submit]').forEach(b=>b.disabled=true);
  return;
}

/* ── Verifica o perfil após autenticar; entra ou explica o motivo ── */
async function seguirSeAprovado(user,alvoMsg){
  const {data:p,error}=await sb.from('perfis').select('status').eq('id',user.id).maybeSingle();
  if(!error&&p&&p.status==='aprovado'){ location.replace(WG.DESTINOS[volta]); return true; }
  try{ await sb.rpc('registrar_acesso'); }catch(e){}   // registra a tentativa negada
  await sb.auth.signOut();
  avisoStatus(alvoMsg,error||!p?'erro':p.status);
  return false;
}

/* ── ENTRAR ── */
let falhas=0, bloqueadoAte=0;
$('f-entrar').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const email=$('e-email').value.trim(), senha=$('e-senha').value;
  if(Date.now()<bloqueadoAte){
    msg('m-entrar','warn','Muitas tentativas. Aguarde '+Math.ceil((bloqueadoAte-Date.now())/1000)+' s.');
    return;
  }
  if(!email||!senha){ msg('m-entrar','err','Informe e-mail e senha.'); return; }
  msg('m-entrar'); ocupado($('b-entrar'),true);
  try{
    const {data,error}=await sb.auth.signInWithPassword({email,password:senha});
    if(error){
      falhas++;
      if(falhas>=5){ bloqueadoAte=Date.now()+Math.min(30000*(falhas-4),300000); }
      if(/not confirmed/i.test(error.message)) msg('m-entrar','warn','Confirme seu e-mail pelo link que enviamos antes de entrar.');
      else if(error.status===429) msg('m-entrar','warn','Muitas tentativas. Aguarde alguns minutos e tente novamente.');
      else msg('m-entrar','err','E-mail ou senha inválidos.');
      $('e-senha').value=''; $('e-senha').focus();
      return;
    }
    falhas=0;
    await seguirSeAprovado(data.user,'m-entrar');
  }catch(e){
    console.error(e); msg('m-entrar','err','Falha de conexão. Verifique a internet e tente novamente.');
  }finally{ ocupado($('b-entrar'),false); }
});

/* ── SOLICITAR ACESSO ── */
$('f-solicitar').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const v=id=>$(id).value.trim();
  const nome=v('s-nome'), email=v('s-email'), orgao=v('s-orgao'), motivo=v('s-motivo');
  const senha=$('s-senha').value;
  if(!nome||!email||!orgao||!motivo){ msg('m-solicitar','err','Preencha nome, e-mail, órgão e o motivo do acesso.'); return; }
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ msg('m-solicitar','err','E-mail inválido.'); return; }
  const prob=problemaSenha(senha);
  if(prob){ msg('m-solicitar','err',prob); return; }
  if(senha!==$('s-senha2').value){ msg('m-solicitar','err','As senhas não conferem.'); return; }
  if(!$('s-termo').checked){ msg('m-solicitar','err','É necessário aceitar o termo de uso.'); return; }
  msg('m-solicitar'); ocupado($('b-solicitar'),true);
  try{
    const {data,error}=await sb.auth.signUp({email,password:senha,options:{
      emailRedirectTo:URL_LOGIN,
      data:{nome,orgao,cargo:v('s-cargo'),telefone:v('s-tel'),motivo}
    }});
    if(error){
      if(error.status===429) msg('m-solicitar','warn','Muitas solicitações em pouco tempo. Tente novamente mais tarde.');
      else if(/password/i.test(error.message)) msg('m-solicitar','err','Senha recusada pelo servidor: escolha uma senha mais forte.');
      else msg('m-solicitar','err','Não foi possível enviar a solicitação. Tente novamente.');
      return;
    }
    if(data.session) await sb.auth.signOut();   // caso a confirmação de e-mail esteja desligada
    $('f-solicitar').reset(); $('s-forca').style.width='0';
    msg('m-solicitar','ok','Solicitação enviada! Confirme seu e-mail pelo link que enviamos e aguarde a aprovação do administrador.');
  }catch(e){
    console.error(e); msg('m-solicitar','err','Falha de conexão. Verifique a internet e tente novamente.');
  }finally{ ocupado($('b-solicitar'),false); }
});

/* ── ESQUECI A SENHA ── */
$('f-esqueci').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const email=$('r-email').value.trim();
  if(!email){ msg('m-esqueci','err','Informe o e-mail.'); return; }
  ocupado($('b-esqueci'),true);
  try{ await sb.auth.resetPasswordForEmail(email,{redirectTo:URL_LOGIN}); }catch(e){ console.error(e); }
  ocupado($('b-esqueci'),false);
  // mesma resposta sempre: não revela se o e-mail existe
  msg('m-esqueci','ok','Se houver uma conta com esse e-mail, você receberá um link em instantes.');
});

/* ── NOVA SENHA ── */
let emRecuperacao=/type=recovery/.test(location.hash);
sb.auth.onAuthStateChange(ev=>{ if(ev==='PASSWORD_RECOVERY'){ emRecuperacao=true; mostrar('f-nova'); } });
$('f-nova').addEventListener('submit',async ev=>{
  ev.preventDefault();
  const senha=$('n-senha').value;
  const prob=problemaSenha(senha);
  if(prob){ msg('m-nova','err',prob); return; }
  if(senha!==$('n-senha2').value){ msg('m-nova','err','As senhas não conferem.'); return; }
  ocupado($('b-nova'),true);
  const {error}=await sb.auth.updateUser({password:senha});
  ocupado($('b-nova'),false);
  if(error){ msg('m-nova','err','Não foi possível alterar a senha. Solicite um novo link.'); return; }
  emRecuperacao=false;
  await sb.auth.signOut();
  history.replaceState(null,'',location.pathname+location.search);
  mostrar('f-entrar');
  msg('m-entrar','ok','Senha alterada. Entre com a nova senha.');
});

/* ── Estado inicial ── */
(async()=>{
  const aviso=params.get('aviso');
  if(aviso) avisoStatus('m-entrar',aviso);
  if(/error_code=|error=/.test(location.hash)) msg('m-entrar','warn','O link do e-mail expirou ou já foi usado. Solicite um novo.');
  const confirmouEmail=/type=signup/.test(location.hash);
  const {data:{session}}=await sb.auth.getSession();   // processa tokens de links de e-mail
  if(emRecuperacao){ mostrar('f-nova'); return; }
  if(location.hash) history.replaceState(null,'',location.pathname+location.search);
  if(!session) return;
  const ok=await seguirSeAprovado(session.user,'m-entrar');
  if(!ok&&confirmouEmail) msg('m-entrar','ok','E-mail confirmado! Sua solicitação está aguardando aprovação do administrador.');
})();
})();
