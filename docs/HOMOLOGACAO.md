# Ambiente de homologação (teste real)

Ambiente independente para validar a plataforma com a **API real da Meta** e a **API real da Anthropic**
antes de qualquer merge na `main`. Tudo roda a partir da branch **`fase-6-prospeccao`**.

```
 Navegador ──HTTPS──▶ Vercel (Next.js: telas, OAuth da Meta, ações)
                         │  DATABASE_URL (pooler "transaction", porta 6543)
                         ▼
                   Supabase (Postgres, região São Paulo)
                         ▲  DATABASE_URL (pooler "session", porta 5432)
                         │
                   Railway (worker: prospecções, descoberta, atividade, análises)
                         │  antes de cada deploy: npm run db:migrate
                         ▼
          graph.facebook.com (Meta)      api.anthropic.com (Claude)
```

- **Nada é enviado ao Instagram pela plataforma.** O envio de mensagens é sempre manual.
- **Chaves e tokens** ficam só nas variáveis de ambiente dos serviços. Nunca no código, no Git ou em mensagens.
- O token do Instagram é salvo **criptografado** no banco (`ENCRYPTION_KEY`).

---

## 0. Custos (confira os valores nas páginas oficiais antes de contratar)

| Serviço | Plano | Custo | Observação |
|---|---|---|---|
| Supabase | Free | US$ 0 | 500 MB de banco. Projetos sem atividade por ~1 semana são **pausados** (dá para reativar). |
| Railway | Hobby | **US$ 5/mês** (inclui US$ 5 de uso) | Necessário para o worker ficar ligado. O plano Free (US$ 1 de uso, serviços que dormem) não serve para o worker. |
| Vercel | Hobby | US$ 0 | **Uso pessoal e não comercial.** Ferramenta de agência é uso comercial, o que exige o plano **Pro** (pago, por usuário). Alternativa: hospedar o app também no Railway (ver item 3B). |
| Meta (Graph API) | — | US$ 0 | Sujeita a limites de uso e à cota de 30 hashtags/7 dias. |
| Anthropic | Pago por uso | Variável | Estimativa por perfil: análise ≈ US$ 0,01–0,05; preparação das 3 mensagens com marcadores de IA ≈ US$ 0,01–0,03. Defina o **teto mensal** em Configurações e um limite de gasto no Console da Anthropic. |

Para um teste pequeno (1–2 hashtags, 10–30 perfis), o gasto de IA esperado fica abaixo de **US$ 2**.

---

## 1. Supabase (banco)

1. Crie um projeto em supabase.com: nome `prospecta-homolog`, região **South America (São Paulo)** e uma senha forte para o banco (guarde num gerenciador de senhas).
2. Em **Project Settings → Database → Connection string**, copie duas URLs:
   - **Transaction pooler** (porta **6543**): vai para a **Vercel**.
   - **Session pooler** (porta **5432**): vai para o **Railway** (worker e migrations). O pooler funciona por IPv4, o que evita problemas de rede.
3. Não é preciso rodar SQL manualmente. As 15 migrations (`drizzle/0000` a `0014`) são aplicadas pelo Railway antes de cada deploy (`preDeployCommand`), e todas as tabelas ficam com **RLS ativo**.

## 2. Railway (worker)

1. railway.com → **New Project → Deploy from GitHub repo** → `claude-instagram-`.
2. No serviço criado, em **Settings → Source**, escolha a branch **`fase-6-prospeccao`**.
3. O arquivo `railway.json` já define:
   - build: `npm run typecheck` (o worker não precisa do build do Next);
   - **antes de cada deploy:** `npm run db:migrate`;
   - **start:** `npm run worker`;
   - reinício automático em caso de falha.
4. Em **Variables**, cadastre as variáveis da tabela do item 4 (coluna Railway).
5. O serviço **não precisa de domínio público**: o worker não recebe requisições.

## 3A. Vercel (app)

1. vercel.com → **Add New → Project** → importe `claude-instagram-`. Crie um projeto separado, por exemplo `prospecta-homolog`.
2. Em **Settings → Git → Production Branch**, use **`fase-6-prospeccao`**. A `main` não é usada.
3. O `vercel.json` fixa a região **gru1** (São Paulo), perto do Supabase.
4. Cadastre as variáveis da tabela do item 4 (coluna Vercel) e faça o deploy.
5. Anote a URL final (ex.: `https://prospecta-homolog.vercel.app`). Ela é o `APP_URL` e a base do callback da Meta.

## 3B. Alternativa sem Vercel: app também no Railway

Para evitar o plano Pro da Vercel no teste, crie no mesmo projeto do Railway um **segundo serviço** a partir do mesmo repositório e branch, com:

| Configuração | Valor |
|---|---|
| Build Command | `npm run build` |
| Start Command | `npm start` |
| Pre-deploy | vazio (as migrations já rodam no worker) |
| Domínio | **Settings → Networking → Generate Domain** |

Use a URL gerada como `APP_URL`. Esse serviço consome parte dos US$ 5 de uso do Hobby (e o que passar disso é cobrado por uso).

## 4. Variáveis de ambiente

Gere os segredos **no seu computador**, com `openssl rand -base64 32` (um valor diferente para cada um), e cole direto no painel de cada serviço.

| Variável | Vercel | Railway | Valor |
|---|---|---|---|
| `NODE_ENV` | (automático) | `production` | — |
| `DATABASE_URL` | ✅ | ✅ | Vercel: pooler **transaction** (6543). Railway: pooler **session** (5432). |
| `APP_URL` | ✅ | ✅ | URL pública do app (sem barra no final) |
| `APP_TIMEZONE` | ✅ | ✅ | `America/Sao_Paulo` |
| `ADMIN_PASSWORD` | ✅ | — | Senha forte de acesso ao painel |
| `SESSION_SECRET` | ✅ | — | `openssl rand -base64 32` |
| `ENCRYPTION_KEY` | ✅ | ✅ | `openssl rand -base64 32`. **O mesmo valor nos dois**: o worker precisa ler o token do Instagram. |
| `META_APP_ID` | ✅ | ✅ | Painel do app da Meta → Configurações → Básico |
| `META_APP_SECRET` | ✅ | ✅ | idem (chave secreta) |
| `META_GRAPH_API_VERSION` | ✅ | ✅ | `v23.0` |
| `ANTHROPIC_API_KEY` | ✅ | ✅ | Console da Anthropic → API Keys |
| `AI_MODEL` | ✅ | ✅ | `claude-opus-5-5` (padrão). Para gastar menos: `claude-sonnet-5-5`. |
| `AI_EFFORT` | ✅ | ✅ | `medium` |
| `AI_MONTHLY_BUDGET_USD` | ✅ | ✅ | Ex.: `5`. Pode ser ajustado depois na tela. |
| `DISCOVERY_WORKER` | `off` | — | O worker roda no Railway, não na Vercel. |
| `DISCOVERY_MIN_INTERVAL_MS` | — | ✅ | `1500` |
| `LOG_LEVEL` | ✅ | ✅ | `info` |

**Não defina** `META_GRAPH_BASE_URL`, `ALLOW_TEST_GRAPH_URL` nem `ANTHROPIC_BASE_URL`: elas existem só para os testes automatizados, e a primeira é bloqueada em produção.

## 5. App da Meta (developers.facebook.com)

1. **Meus apps → Criar app**, tipo **Empresa (Business)**.
2. Adicione os produtos **Instagram** (API com login do Facebook) e **Login do Facebook para Empresas**.
3. **URI de redirecionamento OAuth válido:** `APP_URL` + `/api/integrations/meta/callback`.
4. Em **Funções do app**, a sua conta do Facebook precisa ser **administradora** (ou desenvolvedora/testadora).
5. Em **Análise do app → Permissões e recursos**, deixe com **acesso padrão** (Standard Access):
   - permissões `instagram_basic`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement` e `business_management`;
   - o recurso **Instagram Public Content Access**.
6. A conta do Instagram precisa ser **profissional** (Empresa ou Criador) e estar ligada a uma **Página do Facebook** que você administra.

### O que a documentação oficial diz sobre acesso (verificado em 01/12/2026)

- **Acesso padrão** é concedido automaticamente a todos os apps Business, **mas só vale para pessoas com papel no app**. Para uso só seu (você administrando o app), isso deve bastar.
- **Acesso avançado** (para pessoas sem papel no app) exige **verificação da empresa** e **App Review**.
- A página da busca por hashtag diz que o recurso exige App Review de *Instagram Public Content Access* + `instagram_basic`. Na prática, isso vale para o acesso avançado. **Se o acesso padrão basta para a sua conta é exatamente o que o diagnóstico do item 6 confirma.**
- A busca por hashtag **não informa o autor** dos posts (`username` não é permitido). Os candidatos vêm das **@menções nas legendas**.
- Limite de **30 hashtags únicas por conta a cada 7 dias**. Repetir uma hashtag dentro da janela não gasta vaga. `recent_media` cobre as últimas 24 h.
- A partir de 16/02/2027, `top_media` passa a trazer no máximo 200 resultados por hashtag.
- A Business Discovery só retorna contas **profissionais**. Contas pessoais não aparecem.

## 6. Diagnóstico real (antes do teste)

Em **Configurações → Instagram (Meta)**, depois de **Conectar Instagram**, use **Diagnóstico real da integração**:

| Verificação | Consome cota de hashtag? | O que prova |
|---|---|---|
| Conta profissional | não | Token válido e conta ligada |
| Permissões concedidas | não | Quais permissões o login concedeu ou recusou |
| Business Discovery | não | Leitura de seguidores, posts e curtidas de um @ profissional |
| Cota de hashtags | não | Quantas das 30 vagas já foram usadas (dado da Meta) |
| Busca por hashtag | **sim, 1 vaga** (só se informada) | Acesso ao recurso e **rendimento real** (quantos posts têm @menções) |

Cada falha mostra o **código e a mensagem exatos da Meta**, com a orientação correspondente. O resultado também fica registrado na auditoria.

Em **Configurações → Inteligência artificial**, use **Verificar chave**. Isso confirma a chave e o modelo sem gerar custo.

## 7. Roteiro do primeiro teste real

| # | Passo | Resultado esperado | Anote |
|---|---|---|---|
| 1 | Conectar o Instagram | "Conectada · @sua.conta" | — |
| 2 | Rodar o diagnóstico com 1 hashtag | Todas as verificações ✅ | Códigos de erro, se houver |
| 3 | Configurações → Agência e teto de IA (ex.: US$ 5) | Salvo | — |
| 4 | Criar uma prospecção com 1–2 hashtags e seguidores mín./máx. | "Não iniciada" | — |
| 5 | Iniciar | "Em andamento", com a busca no worker | Tempo até os primeiros perfis |
| 6 | Acompanhar as abas Qualificados / A confirmar / Não qualificados | Perfis reais com análise | Quantos candidatos vieram de @menções |
| 7 | Mensagens → Modelos: 1 modelo por estilo | Prévia com um perfil real | — |
| 8 | Preparar mensagens de 1 perfil qualificado | 3 mensagens com os dados reais | Custo mostrado |
| 9 | Revisar, editar, aprovar, copiar e enviar pelo Instagram | Enviada **por você** | — |
| 10 | Marcar como enviada e, quando responderem, registrar a resposta | Contatado → Respondeu | — |

## 8. Problemas comuns

| Sintoma | Causa provável |
|---|---|
| Erro de redirecionamento no login da Meta | A URI no app da Meta difere de `APP_URL/api/integrations/meta/callback` |
| "Permissão ausente" na hashtag (código 10) | Instagram Public Content Access sem acesso padrão, ou sua conta sem papel no app |
| Business Discovery código 110 | O @ não é conta profissional |
| Worker não processa | `ENCRYPTION_KEY` diferente entre Vercel e Railway, ou `DATABASE_URL` errada no Railway |
| Análises paradas | Teto de IA atingido (aviso em Configurações) ou `ANTHROPIC_API_KEY` ausente no Railway |
| Banco "pausado" | Supabase Free pausa projetos inativos. Reative no painel. |
