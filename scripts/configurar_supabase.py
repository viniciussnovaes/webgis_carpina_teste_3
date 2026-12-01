"""
Configura o Supabase do WebGIS Carpina de ponta a ponta.

Uso:
  1. Crie o arquivo .env.supabase na raiz do projeto (já está no .gitignore):
        SUPABASE_ACCESS_TOKEN=sbp_...            (supabase.com/dashboard/account/tokens)
        SITE_URL=https://seu-dominio.vercel.app
        # opcional — se o projeto já existir:
        # PROJECT_REF=abcdefghijklmnop
        # opcional — SMTP próprio para os e-mails de confirmação/recuperação:
        # SMTP_HOST=smtp.office365.com
        # SMTP_PORT=587
        # SMTP_USER=webgis@dominio.com.br
        # SMTP_PASS=...
        # SMTP_SENDER=webgis@dominio.com.br
  2. python scripts/configurar_supabase.py

O script é idempotente: pode ser executado de novo para reenviar camadas
ou reaplicar o setup.sql. Nenhuma chave secreta é impressa nem gravada no site.
"""
import json
import re
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ENV = RAIZ / ".env.supabase"
API = "https://api.supabase.com/v1"
UA = "webgis-carpina-setup/1.0"
REGIAO = "sa-east-1"  # São Paulo
CAMADAS = [
    "Limites_Carpina_IBGE.geojson", "Lote_Cadastro_IPTU.geojson", "Imoveis_INCRA_Carpina.geojson",
    "Quadra_viaria_Cadastro.geojson", "Setor_01_Carpina.geojson", "Setor_02_Carpina.geojson",
    "Setor_03_Carpina.geojson", "Setor_04_Carpina.geojson", "Setor_05_Carpina.geojson",
    "Setor_06_Carpina.geojson", "Logradouros_Carpina.geojson",
]


def ler_env():
    if not ENV.exists():
        sys.exit(f"Arquivo {ENV.name} não encontrado. Veja as instruções no topo deste script.")
    env = {}
    for linha in ENV.read_text(encoding="utf-8").splitlines():
        linha = linha.strip()
        if linha and not linha.startswith("#") and "=" in linha:
            k, v = linha.split("=", 1)
            env[k.strip()] = v.strip()
    for k in ("SUPABASE_ACCESS_TOKEN", "SITE_URL"):
        if not env.get(k):
            sys.exit(f"Preencha {k} em {ENV.name}.")
    env["SITE_URL"] = env["SITE_URL"].rstrip("/")
    return env


def gravar_env(chave, valor):
    texto = ENV.read_text(encoding="utf-8")
    if re.search(rf"^{chave}=", texto, re.M):
        texto = re.sub(rf"^{chave}=.*$", f"{chave}={valor}", texto, flags=re.M)
    else:
        texto = texto.rstrip("\n") + f"\n{chave}={valor}\n"
    ENV.write_text(texto, encoding="utf-8")


def req(metodo, url, token, corpo=None, tipo="application/json", extra=None):
    dados = corpo if isinstance(corpo, (bytes, type(None))) else json.dumps(corpo).encode()
    h = {"Authorization": f"Bearer {token}", "User-Agent": UA, "Accept": "application/json"}
    if dados is not None:
        h["Content-Type"] = tipo
    h.update(extra or {})
    r = urllib.request.Request(url, data=dados, method=metodo, headers=h)
    try:
        with urllib.request.urlopen(r, timeout=120) as resp:
            txt = resp.read().decode() or "null"
            return json.loads(txt) if txt.strip()[:1] in "[{n" else txt
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"{metodo} {url.split('?')[0]} → HTTP {e.code}: {e.read().decode()[:400]}") from None


def criar_projeto(env, tok):
    orgs = req("GET", f"{API}/organizations", tok)
    if orgs:
        org = orgs[0]
    else:
        print("• Conta sem organização: criando 'WebGIS Carpina' (plano gratuito)…")
        org = req("POST", f"{API}/organizations", tok, {"name": "WebGIS Carpina"})
    print(f"• Criando projeto 'webgis-carpina' na organização '{org['name']}' ({REGIAO})…")
    senha_db = secrets.token_urlsafe(24)
    proj = req("POST", f"{API}/projects", tok, {
        "name": "webgis-carpina", "organization_id": org["id"],
        "region": REGIAO, "db_pass": senha_db,
    })
    gravar_env("PROJECT_REF", proj["id"])
    gravar_env("DB_PASSWORD", senha_db)
    return proj["id"]


def aguardar_projeto(ref, tok):
    print("• Aguardando o projeto ficar pronto", end="", flush=True)
    for _ in range(90):
        st = req("GET", f"{API}/projects/{ref}", tok).get("status")
        if st == "ACTIVE_HEALTHY":
            print(" ok")
            return
        print(".", end="", flush=True)
        time.sleep(10)
    sys.exit("\nO projeto não ficou pronto em 15 min. Rode o script de novo mais tarde.")


def rodar_sql(ref, tok):
    sql = (RAIZ / "supabase" / "setup.sql").read_text(encoding="utf-8")
    for tentativa in range(6):
        try:
            req("POST", f"{API}/projects/{ref}/database/query", tok, {"query": sql})
            print("• Banco configurado (tabelas, RLS, funções e bucket privado).")
            return
        except RuntimeError as e:
            if tentativa == 5:
                raise
            print(f"  (banco ainda iniciando, nova tentativa em 15 s: {str(e)[:120]})")
            time.sleep(15)


def chaves(ref, tok):
    ks = req("GET", f"{API}/projects/{ref}/api-keys?reveal=true", tok)
    por_nome = {k.get("name"): k.get("api_key") for k in ks}
    if not por_nome.get("anon") or not por_nome.get("service_role"):
        sys.exit("Não foi possível obter as chaves anon/service_role do projeto.")
    return por_nome["anon"], por_nome["service_role"]


def enviar_camadas(ref, service):
    base = f"https://{ref}.supabase.co/storage/v1/object/camadas"
    for nome in CAMADAS:
        arq = RAIZ / "dados" / "camadas" / nome
        req("POST", f"{base}/{nome}", service, arq.read_bytes(), tipo="application/json",
            extra={"apikey": service, "x-upsert": "true"})
        print(f"  + {nome} ({arq.stat().st_size / 1024:.0f} KB)")
    print(f"• {len(CAMADAS)} camadas enviadas ao bucket privado 'camadas'.")


def configurar_auth(ref, tok, env):
    site = env["SITE_URL"]
    cfg = {
        "site_url": site,
        "uri_allow_list": ",".join([
            f"{site}/login", f"{site}/login.html",
            "http://127.0.0.1:5500/login.html", "http://localhost:5500/login.html",
            "http://127.0.0.1:8000/login.html", "http://localhost:8000/login.html",
        ]),
        "disable_signup": False,          # necessário para "Solicitar acesso"
        "mailer_autoconfirm": False,      # exige confirmação de e-mail
        "password_min_length": 10,
        "password_required_characters": "abcdefghijklmnopqrstuvwxyz:ABCDEFGHIJKLMNOPQRSTUVWXYZ:0123456789",
    }
    if env.get("SMTP_HOST"):
        cfg.update({
            "smtp_host": env["SMTP_HOST"], "smtp_port": env.get("SMTP_PORT", "587"),
            "smtp_user": env.get("SMTP_USER", ""), "smtp_pass": env.get("SMTP_PASS", ""),
            "smtp_admin_email": env.get("SMTP_SENDER", env.get("SMTP_USER", "")),
            "smtp_sender_name": "WebGIS Carpina",
        })
    req("PATCH", f"{API}/projects/{ref}/config/auth", tok, cfg)
    print("• Autenticação: confirmação de e-mail, senha forte (10+, maiúsc./minúsc./números) e URLs de retorno."
          + (" SMTP próprio configurado." if env.get("SMTP_HOST") else " (SMTP próprio NÃO configurado.)"))


def preencher_config(ref, anon):
    p = RAIZ / "js" / "config.js"
    s = p.read_text(encoding="utf-8")
    s = re.sub(r"SUPABASE_URL:'[^']*'", f"SUPABASE_URL:'https://{ref}.supabase.co'", s)
    s = re.sub(r"SUPABASE_ANON_KEY:'[^']*'", f"SUPABASE_ANON_KEY:'{anon}'", s)
    p.write_text(s, encoding="utf-8", newline="\n")
    print("• js/config.js preenchido (URL + chave pública anon).")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    env = ler_env()
    tok = env["SUPABASE_ACCESS_TOKEN"]
    ref = env.get("PROJECT_REF") or criar_projeto(env, tok)
    aguardar_projeto(ref, tok)
    rodar_sql(ref, tok)
    anon, service = chaves(ref, tok)
    enviar_camadas(ref, service)
    configurar_auth(ref, tok, env)
    preencher_config(ref, anon)
    print(f"\nPronto. Projeto: https://supabase.com/dashboard/project/{ref}")


if __name__ == "__main__":
    main()
