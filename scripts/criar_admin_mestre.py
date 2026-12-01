"""
Cria (ou atualiza) uma conta de ADMINISTRADOR MESTRE no Supabase.

A conta fica com e-mail já confirmado, status 'aprovado' e papel 'admin',
e não pode ser bloqueada, recusada nem rebaixada pelo site.

Uso:
  python scripts/criar_admin_mestre.py email@dominio.com
  (a senha é pedida no terminal; ou defina a variável de ambiente WG_SENHA)

Requer .env.supabase com SUPABASE_ACCESS_TOKEN e PROJECT_REF.
A senha não é gravada em nenhum arquivo nem impressa.
"""
import getpass
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from configurar_supabase import API, RAIZ, chaves, ler_env, req  # noqa: E402


def sql(ref, tok, consulta):
    return req("POST", f"{API}/projects/{ref}/database/query", tok, {"query": consulta})


def senha_valida(s):
    return len(s) >= 10 and re.search(r"[a-z]", s) and re.search(r"[A-Z]", s) and re.search(r"\d", s)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2 or "@" not in sys.argv[1]:
        sys.exit("Uso: python scripts/criar_admin_mestre.py email@dominio.com")
    email = sys.argv[1].strip().lower()
    senha = os.environ.get("WG_SENHA") or getpass.getpass("Senha: ")
    if not senha_valida(senha):
        sys.exit("Senha fraca: mínimo 10 caracteres, com maiúsculas, minúsculas e números.")

    env = ler_env()
    tok, ref = env["SUPABASE_ACCESS_TOKEN"], env.get("PROJECT_REF")
    if not ref:
        sys.exit("PROJECT_REF ausente em .env.supabase. Rode antes scripts/configurar_supabase.py.")

    # 1. Registra o e-mail como mestre e reaplica o setup (idempotente)
    e = email.replace("'", "''")
    sql(ref, tok, f"create table if not exists public.admins_mestre (email text primary key "
                  f"check (email = lower(email))); insert into public.admins_mestre (email) "
                  f"values ('{e}') on conflict (email) do nothing;")
    sql(ref, tok, (RAIZ / "supabase" / "setup.sql").read_text(encoding="utf-8"))
    print("• Banco atualizado (regra de administrador mestre).")

    # 2. Cria ou atualiza a conta no Auth (e-mail já confirmado)
    _, service = chaves(ref, tok)
    auth = f"https://{ref}.supabase.co/auth/v1/admin/users"
    h = {"apikey": service}
    linhas = sql(ref, tok, f"select id from auth.users where lower(email) = '{e}'")
    corpo = {"password": senha, "email_confirm": True}
    if linhas:
        req("PUT", f"{auth}/{linhas[0]['id']}", service, corpo, extra=h)
        print("• Conta existente: senha redefinida e e-mail confirmado.")
    else:
        req("POST", auth, service, {**corpo, "email": email,
                                    "user_metadata": {"nome": "Administrador mestre"}}, extra=h)
        print("• Conta criada com e-mail confirmado.")

    # 3. Garante o perfil mestre e confere
    sql(ref, tok, f"update public.perfis set mestre = true, status = 'aprovado', papel = 'admin', "
                  f"decidido_em = coalesce(decidido_em, now()) where lower(email) = '{e}'")
    p = sql(ref, tok, f"select status, papel, mestre from public.perfis where lower(email) = '{e}'")
    if not p:
        sys.exit("Perfil não encontrado após criar a conta.")
    print(f"• Perfil: status={p[0]['status']}, papel={p[0]['papel']}, mestre={p[0]['mestre']}")


if __name__ == "__main__":
    main()
