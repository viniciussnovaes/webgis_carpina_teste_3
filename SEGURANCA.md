# Segurança do WebGIS Carpina

## 1. Análise (situação antes desta atualização)

| # | Gravidade | Problema | Situação |
|---|-----------|----------|----------|
| 1 | **Crítica** | O repositório `github.com/viniciussnovaes/webgis_carpina_teste_2` é **público** e contém os GeoJSON do cadastro, incluindo **nome de proprietários** (`propr_nome`) — dado pessoal protegido pela LGPD. | **Ação manual necessária** (passo 8). |
| 2 | **Crítica** | No Vercel, os GeoJSON eram servidos como arquivos estáticos: qualquer pessoa com a URL (`/Arquivos_base/Lote_Cadastro_IPTU.geojson`) baixava tudo, sem login. | Corrigido: dados vão para um bucket **privado** no Supabase; `.vercelignore` impede a publicação dos `.geojson`. |
| 3 | Alta | Sistema sem autenticação. | Corrigido: login com e-mail + senha, cadastro com aprovação do administrador. |
| 4 | Média | Sem cabeçalhos de segurança (CSP, proteção contra clickjacking, HSTS). | Corrigido em `vercel.json`. |
| 5 | Média | Páginas indexáveis por buscadores. | Corrigido: `noindex` (meta + cabeçalho). |
| 6 | Baixa | Arquivos soltos: `index copy.html`, `Arquivos_base/Imoveis_INCRA.geojson` (45 MB, não usado). | Excluídos do deploy; recomendo apagar ou mover para fora da pasta. |

Pontos que já estavam bons: os atributos exibidos no mapa passam por `escapeHtml` (sem XSS a partir dos dados) e as bibliotecas são locais.

## 2. Como funciona agora

```
Usuário ──► login.html ──(Supabase Auth: e-mail + senha)──► perfil "pendente"
                                                              │
Administrador ──► admin.html ── aprova / recusa / bloqueia ───┘
                                                              │
Usuário aprovado ──► index.html ──► baixa camadas do bucket privado "camadas"
                                    (o SERVIDOR confere se está aprovado — RLS)
```

- **Solicitar acesso**: nome, e-mail, órgão, cargo, telefone, motivo e aceite do termo LGPD. A pessoa confirma o e-mail e fica **pendente**.
- **Painel `admin.html`**: lista todas as pessoas que pediram acesso, com contadores (pendentes, aprovados, recusados, bloqueados), busca, exportação CSV e o **registro de acessos** (solicitações, entradas, acessos negados, saídas e decisões dos administradores).
- **Bloqueio imediato**: ao bloquear alguém, as camadas deixam de carregar na hora (verificação no servidor) e a sessão aberta é encerrada em até 5 minutos.
- **Sessão**: encerra após 30 minutos sem uso (configurável em `js/config.js`).
- **Senha**: mínimo de 10 caracteres com maiúsculas, minúsculas e números; recuperação por e-mail; mensagens genéricas que não revelam se um e-mail existe.
- Um administrador não consegue alterar o próprio status nem o próprio papel (evita se trancar fora por engano).

### Arquivos

| Arquivo | Função |
|---|---|
| `login.html`, `js/login.js` | Entrar, solicitar acesso, recuperar senha |
| `admin.html`, `js/admin.js` | Painel de usuários e auditoria |
| `js/auth.js` | Sessão, bloqueio por inatividade, download protegido das camadas |
| `js/config.js` | URL e chave pública do Supabase |
| `supabase/setup.sql` | Tabelas, regras de acesso (RLS), funções e bucket privado |
| `vercel.json` | Cabeçalhos de segurança e URLs limpas (`/login`, `/admin`) |
| `.vercelignore` | Impede a publicação dos dados no Vercel |
| `lib/supabase.js` | Cliente Supabase v2.45.4 (local, como as demais bibliotecas) |

## 3. Configuração (uma vez)

> **Já configurado** no projeto Supabase `hingwcyebykdbjdlpctc` pelo script
> `scripts/configurar_supabase.py`, que executa os passos 1 a 5 abaixo usando um token
> de acesso guardado em `.env.supabase` (arquivo local, fora do git e do site).
> Para reenviar camadas atualizadas ou reaplicar o `setup.sql`, basta rodar o script de novo
> com um token válido. Os passos manuais abaixo ficam como referência.

1. **Crie um projeto** em [supabase.com](https://supabase.com) (plano gratuito atende; região *South America (São Paulo)*).
2. **Banco**: *SQL Editor → New query*, cole todo o `supabase/setup.sql` e clique em *Run*.
3. **Camadas**: *Storage → bucket `camadas`* (criado pelo script, privado) → envie estes arquivos de `Arquivos_base/` com o mesmo nome:
   `Limites_Carpina_IBGE.geojson`, `Lote_Cadastro_IPTU.geojson`, `Imoveis_INCRA_Carpina.geojson`, `Quadra_viaria_Cadastro.geojson`, `Setor_01_Carpina.geojson` … `Setor_06_Carpina.geojson`, `Logradouros_Carpina.geojson`.
   Para atualizar uma camada depois, basta reenviar o arquivo com o mesmo nome.
4. **Autenticação** (*Authentication*):
   - *Sign In / Providers → Email*: deixe **Confirm email** ligado e *Allow new users to sign up* ligado (é o que permite solicitar acesso).
   - *Password*: tamanho mínimo **10** e exigência de *lowercase, uppercase and digits*.
   - *URL Configuration*: **Site URL** = endereço do Vercel (ex.: `https://webgis-carpina.vercel.app`) e, em **Redirect URLs**, adicione `https://webgis-carpina.vercel.app/login` e o endereço local que você usa para testes (ex.: `http://127.0.0.1:5500/login.html`).
   - *SMTP*: o envio de e-mail padrão do Supabase só entrega para membros da equipe do projeto e tem limite baixo. **Configure um SMTP próprio** (ex.: conta do Microsoft 365 da TPF ou Resend/Brevo) para que confirmações e recuperações de senha cheguem a qualquer usuário.
5. **Chaves**: *Project Settings → API* → copie *Project URL* e a chave *anon public* para `js/config.js`. Nunca use a chave `service_role` no site.
6. **Publique** (commit + push; o Vercel faz o deploy).
7. **Primeiro administrador**: acesse `/login`, clique em *Solicitar acesso* com o seu e-mail, confirme o e-mail e rode no SQL Editor:
   ```sql
   update public.perfis set status = 'aprovado', papel = 'admin', decidido_em = now()
    where email = 'vinicius.pires@tpfe.com.br';
   ```
   A partir daí, as aprovações são feitas pelo botão **Usuários** no cabeçalho do mapa.
8. **Repositório GitHub → privado**: *Settings → General → Danger Zone → Change visibility → Private*. Os GeoJSON continuam no histórico do git; com o repositório privado deixam de ser públicos. O Vercel continua fazendo deploy normalmente.

### Verificação após o deploy

- Abrir `https://SEU-DOMINIO/Arquivos_base/Lote_Cadastro_IPTU.geojson` deve dar **404**.
- Abrir `https://SEU-DOMINIO/` sem login deve levar para `/login`.
- Um usuário pendente deve ver “aguardando aprovação” e não entrar.

## 4. Limitações e próximos passos sugeridos

- O `index.html` usa scripts e `onclick` embutidos, por isso a CSP do mapa precisa de `'unsafe-inline'`. As páginas de login e admin já usam CSP estrita. Mover o script do mapa para `js/mapa.js` permitiria endurecer também o mapa.
- Usuários aprovados podem exportar dados (CSV/GeoJSON/KML), como antes. Se necessário, dá para registrar essas exportações no log ou restringi-las por papel.
- Aviso por e-mail ao administrador quando chega uma nova solicitação exige uma *Edge Function* ou *Database Webhook* no Supabase — hoje o painel mostra o número de pendentes (também no título da aba).
- Autenticação em dois fatores (TOTP) é suportada pelo Supabase e pode ser habilitada para administradores.
