# Ambiente de homologação (teste real)

Ambiente independente para validar a plataforma com a **API real da Meta** e a **API real da Anthropic**
antes de qualquer merge na `main`. Tudo roda a partir da branch **`fase-6-prospeccao`**.

```
 Navegador ──HTTPS──▶ Railway · serviço "web" (Next.js: telas, OAuth da Meta, ações)
                         │  antes de cada deploy: npm run db:migrate
                         │  DATABASE_URL (pooler "session", porta 5432)
                         ▼
                   Supabase (Postgres, região São Paulo)
                         ▲  DATABASE_URL (pooler "session", porta 5432)
                         │
                   Railway · serviço "worker" (prospecções, descoberta, atividade, análises)
                         ▼
          graph.facebook.com (Meta)      api.anthropic.com (Claude)
```

**Hospedagem decidida:** app e worker no **Railway** (plano Hobby, autorizado). A Vercel não é usada.

- **Nada é enviado ao Instagram pela plataforma.** O envio de mensagens é sempre manual.
- **Chaves e tokens** ficam só nas variáveis de ambiente dos serviços. Nunca no código, no Git ou em mensagens.
- O token do Instagram é salvo **criptografado** no banco (`ENCRYPTION_KEY`).

---

## 0. Custos (confira os valores nas páginas oficiais antes de contratar)

| Serviço | Plano | Custo | Observação |
|---|---|---|---|
| Supabase | Free | US$ 0 | 500 MB de banco. Projetos sem atividade por ~1 semana são **pausados** (dá para reativar). |
| Railway | Hobby (**autorizado**) | **US$ 5/mês** (inclui US$ 5 de uso) | App + worker. O uso acima de US$ 5 é cobrado por consumo (CPU/memória/rede). Defina um limite de uso em Workspace → Usage. |
| Meta (Graph API) | — | US$ 0 | Sujeita a limites de uso e à cota de 30 hashtags/7 dias. |
| Anthropic | Pago por uso | Variável | Estimativa por perfil: análise ≈ US$ 0,01–0,05; preparação das 3 mensagens com marcadores de IA ≈ US$ 0,01–0,03. Defina o **teto mensal** em Configurações e um limite de gasto no Console da Anthropic. |

Para um teste pequeno (1–2 hashtags, 10–30 perfis), o gasto de IA esperado fica abaixo de **US$ 2**.

---

## 1. Supabase (banco)

1. Crie um projeto em supabase.com: nome `prospecta-homolog`, região **South America (São Paulo)** e uma senha forte para o banco (guarde num gerenciador de senhas).
2. Em **Project Settings → Database → Connection string**, copie a URL do **Session pooler** (porta **5432**). Ela vai para os dois serviços do Railway. O pooler funciona por IPv4, o que evita problemas de rede.
3. Não é preciso rodar SQL manualmente. As 15 migrations (`drizzle/0000` a `0014`) são aplicadas pelo serviço `web` antes de cada deploy, e todas as tabelas ficam com **RLS ativo**.

## 2. Railway (app + worker)

1. railway.com → **New Project → Deploy from GitHub repo** → `claude-instagram-`. Nome sugerido: `prospecta-homolog`.
2. Crie **dois serviços** a partir do mesmo repositório (o segundo com **+ New → GitHub Repo**) e configure cada um:

| Configuração | Serviço `web` | Serviço `worker` |
|---|---|---|
| Settings → Source → Branch | `fase-6-prospeccao` | `fase-6-prospeccao` |
| Settings → Config-as-code → arquivo | `railway.web.json` | `railway.worker.json` |
| Build | `npm run build` | `npm run typecheck` |
| Antes do deploy | `npm run db:migrate` | — |
| Start | `npm start` | `npm run worker` |
| Verificação de saúde | `/api/health` | — |
| Domínio público | **Settings → Networking → Generate Domain** | não precisa |

3. As migrations rodam **só no `web`**, para não haver duas execuções ao mesmo tempo. Se o worker subir antes das tabelas existirem, ele registra o erro e tenta de novo sozinho.
4. A URL gerada para o `web` (ex.: `https://prospecta-homolog.up.railway.app`) é o `APP_URL` e a base do callback da Meta.

## 4. Variáveis de ambiente

Gere os segredos **no seu computador**, com `openssl rand -base64 32` (um valor diferente para cada um), e cole direto no painel de cada serviço.

| Variável | `web` | `worker` | Valor |
|---|---|---|---|
| `NODE_ENV` | `production` | `production` | — |
| `DATABASE_URL` | ✅ | ✅ | Pooler **session** do Supabase (porta 5432, IPv4). A mesma URL nos dois. |
| `APP_URL` | ✅ | ✅ | URL pública do app (sem barra no final) |
| `APP_TIMEZONE` | ✅ | ✅ | `America/Sao_Paulo` |
| `ADMIN_PASSWORD` | ✅ | — | Senha forte de acesso ao painel |
| `SESSION_SECRET` | ✅ | — | `openssl rand -base64 32` |
| `ENCRYPTION_KEY` | ✅ | ✅ | `openssl rand -base64 32`. **O mesmo valor nos dois**: o worker precisa ler o token do Instagram. Dica: use uma *Shared Variable* do projeto. |
| `META_APP_ID` | ✅ | ✅ | Painel do app da Meta → Configurações → Básico |
| `META_APP_SECRET` | ✅ | ✅ | idem (chave secreta) |
| `META_LOGIN_CONFIG_ID` | ✅ | — | ID da configuração do Login do Facebook para Empresas (passo 5.4) |
| `META_GRAPH_API_VERSION` | ✅ | ✅ | `v23.0` |
| `ANTHROPIC_API_KEY` | ✅ | ✅ | Console da Anthropic → API Keys |
| `AI_MODEL` | ✅ | ✅ | `claude-opus-5-5` (padrão). Para gastar menos: `claude-sonnet-5-5`. |
| `AI_EFFORT` | ✅ | ✅ | `medium` |
| `AI_MONTHLY_BUDGET_USD` | ✅ | ✅ | Ex.: `5`. Pode ser ajustado depois na tela. |
| `DISCOVERY_WORKER` | `off` | — | O app não roda o worker; quem roda é o serviço `worker`. |
| `DISCOVERY_MIN_INTERVAL_MS` | — | ✅ | `1500` |
| `LOG_LEVEL` | ✅ | ✅ | `info` |

**Não defina** `META_GRAPH_BASE_URL`, `ALLOW_TEST_GRAPH_URL` nem `ANTHROPIC_BASE_URL`: elas existem só para os testes automatizados, e a primeira é bloqueada em produção.

## 5. App da Meta (developers.facebook.com)

**Pré-requisitos:** conta do Instagram **profissional** (Empresa ou Criador) ligada a uma **Página do Facebook** que você administra, e cadastro de desenvolvedor em developers.facebook.com.

1. developers.facebook.com/apps/creation: nome `Prospecta Homolog` e o seu e-mail.
2. Caso de uso: role até o fim e escolha **Outro** → tipo **Empresa (Business)**. Portfólio empresarial: "não conectar agora" (ou o da agência).
3. **Adicionar produtos:**
   - **Instagram**, na opção **"API do Instagram com login do Facebook"**. A variante "com login do Instagram" **não** tem busca por hashtag nem Business Discovery.
   - **Login do Facebook para Empresas**.
4. **Login do Facebook para Empresas → Configurações → + Criar configuração:**
   - tipo de token **Token de acesso do usuário**;
   - permissões `instagram_basic`, `instagram_manage_insights`, `pages_show_list`, `pages_read_engagement` e `business_management`;
   - copie o **ID da configuração**, que vai em `META_LOGIN_CONFIG_ID`.
5. **Análise do app → Permissões e recursos:** as cinco permissões acima e o recurso **Instagram Public Content Access** precisam estar com **acesso padrão**. Se algum mostrar o botão "Obter acesso padrão", clique nele.
6. **Configurações → Básico:** copie o **ID do app** (`META_APP_ID`) e a **Chave secreta** (`META_APP_SECRET`). Elas vão **direto** para as variáveis do Railway; não as envie por mensagem.
7. **Depois do deploy:** em Login do Facebook para Empresas → Configurações → **URIs de redirecionamento do OAuth válidos**, adicione `APP_URL` + `/api/integrations/meta/callback`.
8. **Funções do app:** quem cria o app já é administrador. Mantenha o app em **modo de desenvolvimento**.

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
| Worker não processa | `ENCRYPTION_KEY` diferente entre `web` e `worker`, ou `DATABASE_URL` errada no `worker` |
| Análises paradas | Teto de IA atingido (aviso em Configurações) ou `ANTHROPIC_API_KEY` ausente no `worker` |
| Banco "pausado" | Supabase Free pausa projetos inativos. Reative no painel. |
