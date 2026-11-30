# Prospecta: prospecção de influenciadores com IA

Plataforma da agência para descobrir, analisar e abordar influenciadores do Instagram
usando somente fontes de dados permitidas (Meta Graph API, entrada manual, CSV e, no futuro,
provedores licenciados) e a IA Claude (Anthropic).

## Stack

| Camada | Tecnologia |
|---|---|
| App + API | Next.js 15 (App Router, Server Actions), TypeScript |
| UI | Tailwind CSS v4, Radix UI, lucide-react, tema claro/escuro |
| Banco | PostgreSQL (Supabase) + Drizzle ORM e migrations versionadas |
| Jobs (Fase 5+) | pg-boss + worker no Railway |
| IA (Fase 6+) | Anthropic Claude (apenas no servidor) |
| Logs | pino (JSON estruturado, com remoção automática de tokens e chaves) |
| Testes | Vitest com Postgres real |

## Rodando localmente

```bash
cp .env.example .env          # preencha DATABASE_URL
npm install
npm run db:migrate            # aplica as migrations
npm run dev                   # http://localhost:3000
npm run demo:seed             # opcional: dados de DEMONSTRAÇÃO para visualizar o painel
```

### Scripts

| Script | O que faz |
|---|---|
| `npm run dev` / `build` / `start` | Desenvolvimento / build / produção |
| `npm test` | Testes (recria o banco `TEST_DATABASE_URL`, padrão `prospect_test`) |
| `npm run typecheck` / `lint` | Verificações estáticas |
| `npm run db:generate` | Gera uma migration a partir de mudanças no schema |
| `npm run db:migrate` | Aplica as migrations pendentes |
| `npm run db:studio` | Interface visual do banco |
| `npm run demo:seed` / `demo:clear` | Cria/remove dados de demonstração (sempre marcados como demo) |

## Estrutura

```
src/
  app/(app)/        páginas do app (Painel, Configurações, …)
  app/entrar        login do administrador
  app/api/health    health check para Vercel/Railway (público)
  middleware.ts     proteção de acesso do administrador
  components/       design system (ui/) e layout (sidebar, tema)
  db/schema/        schema Drizzle: enums, core, influencers, campaigns, outreach, discovery
  lib/              env validado (zod), logger, utilidades, regras de domínio
  server/           serviços de servidor (repositórios, analytics, settings, auth)
drizzle/            migrations SQL versionadas
tests/              testes unitários e de banco
```

## Acesso e segurança

**Usuário único (administrador).** O login multiusuário e os convites de equipe foram adiados para
uma versão futura. A proteção atual funciona assim:

| Situação | Comportamento |
|---|---|
| `ADMIN_PASSWORD` definida | Todas as páginas, ações e APIs exigem login (`/entrar`). A sessão é um cookie httpOnly assinado com HMAC e vale 7 dias. Trocar a senha encerra todas as sessões. São permitidas 5 tentativas a cada 10 min por IP. |
| Sem senha, em desenvolvimento | Aberto (uso local). |
| Sem senha, em **produção** | **Bloqueado.** O app não abre até a senha ser definida, então nunca fica público sem proteção. |

`/api/health` é público e não expõe detalhes internos. Toda Server Action também chama
`requireAdmin()` (defesa em profundidade).

**Pronto para autenticação futura:** `requireAdmin()` devolve um `Actor`, e as colunas
`created_by`/`changed_by` e a tabela `users` já existem. Para migrar para Supabase Auth, basta
trocar `src/server/auth.ts` e `src/middleware.ts`. O restante do app não muda.

Outras medidas:
- **RLS ativado em todas as tabelas, sem políticas permissivas.** As chaves públicas do Supabase
  não leem nada. Todo acesso passa pelo servidor Next.js.
- Chaves (Anthropic, Meta) existem apenas em variáveis de ambiente do servidor. `src/lib/env.ts`
  se recusa a carregar no navegador. Os logs removem tokens e senhas.
- Tokens de integrações serão gravados criptografados (AES-256-GCM, `ENCRYPTION_KEY`).

### Deploy (Vercel + Railway + Supabase)

1. Supabase: crie o projeto e use a connection string do **pooler** em `DATABASE_URL`.
2. Rode `npm run db:migrate` apontando para o banco de produção.
3. Vercel: configure **`ADMIN_PASSWORD`**, **`SESSION_SECRET`**, `DATABASE_URL`, `APP_TIMEZONE`
   e as chaves de IA/Meta quando chegar a hora.
4. Railway (worker de descoberta) entra na Fase 4.

## Deduplicação de perfis

`upsertInfluencer` (`src/server/influencers/repository.ts`) identifica perfis primeiro por
`ig_user_id` e depois pelo username normalizado. Ela trata troca de username, mescla registros
duplicados preservando histórico, notas e campanhas, e lida com username reutilizado por
outra conta. Usa lock por perfil para workers concorrentes. Tudo isso é coberto por testes.

## Dados reais × demonstração × integrações pendentes

- Toda linha de `influencers` tem `source` (meta_hashtag, meta_business_discovery, manual,
  csv_import, licensed_provider, demo) e `is_demo`.
- O painel **oculta dados de demonstração por padrão**. Quando ativados, aparece um aviso e cada
  item do histórico ganha o selo "demo".
- O status das integrações exibido no app é honesto: "Conectada" só aparece após verificação real.

## Gestão de influenciadores (Fase 3)

| Recurso | Como funciona |
|---|---|
| Tabela | Paginada (50 por página), com ordenação por prioridade, score, seguidores, engajamento, data ou username. Os filtros ficam na URL, então dá para salvar nos favoritos e compartilhar a visualização. |
| Filtros | Busca (@username, nome, bio), seguidores, engajamento, score, nicho, país, cidade, tag, status, potencial, gênero, idioma, origem, e-mail e dados de demonstração. Todos combináveis. |
| Analisar perfil | Busca dados públicos pela **Meta Business Discovery** (só contas Business/Creator). Sem integração configurada, informa o que falta e **não cria dados**. |
| Cadastro manual | Username ou URL. Atributos informados ficam marcados como "informado manualmente". **Métricas não são digitáveis.** |
| Importação | CSV (`,` `;` tab) ou `.xlsx`, até 5 MB e 5.000 linhas. As colunas são reconhecidas em PT/ES/EN. A prévia mostra novos, existentes, duplicados no arquivo e inválidos. Para perfis existentes há três políticas: ignorar, preencher vazios ou atualizar. É possível aplicar uma tag ao lote. |
| Exportação | CSV (UTF-8 com BOM) ou Excel, exatamente com os filtros atuais. Célula vazia = indisponível. O arquivo pode ser reimportado. |
| Ações em massa | Aprovar, rejeitar/restaurar, alterar status, categorizar (nicho + tags) e excluir. Funcionam na página atual ou em "todos os resultados do filtro" (até 5.000). Status alterados geram histórico. |
| Perfil | Métricas com fonte e data, bio, posts recentes (com "curtidas ocultas" quando for o caso), análises de IA, mensagens, notas, histórico de status e de contato, campanhas e evolução de seguidores. |

**Regras de dados:**
- Métricas só vêm da API oficial ou de planilha. As de planilha ficam marcadas com a fonte "Importação CSV" e um selo *CSV* na tabela.
- Planilhas **nunca** sobrescrevem métricas obtidas pela API oficial.
- Valores não reconhecidos (ex.: "muitos", "alto") são descartados com aviso, nunca estimados. Contagens ambíguas como "1.5" também são descartadas.
- O engajamento só é calculado com ≥ 3 posts com curtidas visíveis.
- Gênero e localização não existem na API do Instagram. Aqui eles vêm apenas de informação manual ou de planilha.
- "Rejeitar" tira o perfil da lista e do painel sem apagá-lo. "Excluir" é permanente e pede confirmação.

## Métricas do painel (definições)

| Indicador | Definição |
|---|---|
| Descobertos | Perfis adicionados à base no período |
| Analisados | Perfis com análise de IA no período |
| Alto potencial | Perfis com categoria "alto" (score ≥ 70) cuja última análise ocorreu no período |
| Aprovados | Perfis que chegaram a "Aprovado" ou etapa posterior no período |
| Mensagens geradas | Mensagens criadas no período (3 variações por perfil) |
| Mensagens enviadas | Perfis com primeiro contato no período (evento de envio ou status "Contatado") |
| Taxa de resposta | Dos contatados no período, quantos responderam em qualquer momento depois. Conta como resposta um evento de resposta ou o status Respondeu, Interessado, Não interessado ou Parceria |
| Parcerias fechadas | Perfis que chegaram a "Parceria fechada" no período |
| Funil | Da coorte descoberta no período, quantos chegaram a cada etapa |
| Desempenho por estilo | Por variação (Profissional, Casual, Estratégica): escolhidas, enviadas, respondidas e taxa. O selo "Melhor" só aparece a partir de 20 envios por estilo |

Cada indicador é comparado com o período anterior de mesma duração. Os dados são agrupados por
dia (7 e 30 dias), semana (90 dias) ou mês (12 meses e "Tudo") no fuso `APP_TIMEZONE`.

## Roadmap

| Fase | Escopo | Status |
|---|---|---|
| 0 | Fundação e interface | ✅ |
| 1 | Banco de dados e segurança (inclui acesso do administrador) | ✅ |
| 2 | Painel e análises | ✅ |
| 3 | Gestão de influenciadores e importação CSV/Excel | ✅ |
| 4 | Descoberta por hashtag no Instagram (Meta Graph API) | Próxima |
| 5 | Análise e score com IA (Claude) | |
| 6 | Gerador de mensagens com IA | |
| 7 | CRM de prospecção e campanhas | |
| 8 | Análises avançadas e relatórios | |
| Futura | Autenticação multiusuário (Supabase Auth) e equipe | Adiada |
