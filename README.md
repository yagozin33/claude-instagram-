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
| `npm run worker` | Worker de descoberta por hashtag (processo contínuo) |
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
4. Railway: crie um serviço com o comando `npm run worker` e as mesmas variáveis. Ou rode tudo num único servidor com `DISCOVERY_WORKER=inline`.
5. Configure a Meta seguindo [docs/META_SETUP.md](docs/META_SETUP.md).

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

## Descoberta por hashtag (Fase 4)

Guia completo de configuração da Meta: **[docs/META_SETUP.md](docs/META_SETUP.md)**. O mesmo guia aparece no app em Configurações.

**Como funciona (somente API oficial):**
1. **Conectar Instagram** (Configurações): login com Facebook (OAuth). O token de longa duração fica **criptografado** (AES-256-GCM) e cada conexão é verificada de verdade. Alternativa: token de System User por variável de ambiente.
2. **Nova busca**: hashtags ilimitadas (digitar, colar uma lista), filtros de seguidores e engajamento (aplicados com dados reais), nichos e países (guardados para a análise com IA da Fase 5), posts em destaque e/ou recentes, limite de posts por hashtag. As configurações podem ser salvas.
3. **Worker** (segundo plano): `ig_hashtag_search` → `top_media`/`recent_media` → extrai **@menções** das legendas, porque a API não informa o autor do post → confirma cada candidato via **Business Discovery** → salva só perfis Business/Creator dentro dos filtros. Perfis que já estão na base são vinculados sem gastar chamada.
4. **Sessões**: histórico com progresso por hashtag, candidatos e resultados. Dá para pausar, retomar e cancelar a qualquer momento. O progresso (cursores e fila) fica no banco, então reiniciar o worker é seguro.

**Limites respeitados automaticamente:**
- **30 hashtags únicas / 7 dias por conta.** A cota é exibida na tela. Hashtags acima do limite aguardam e a sessão retoma sozinha quando a vaga abre. Repetir uma hashtag da janela não gasta vaga.
- **Limite de requisições.** O worker lê `X-App-Usage`/`X-Business-Use-Case-Usage` e pausa 15 min quando o uso passa de 80%. Se receber bloqueio (códigos 4/17/32/613), espera 1h e retoma.
- **Token expirado ou sem permissão** (App Review pendente): a sessão para com uma mensagem clara e é retomada depois da correção, sem perder nada.
- Intervalo mínimo entre chamadas: `DISCOVERY_MIN_INTERVAL_MS` (padrão 1,5 s).

**Testes:** o motor é testado contra uma Meta simulada (fluxo completo, pausa/retomada, cota, limites, erros). Em testes de navegador, `META_GRAPH_BASE_URL` aponta para um servidor local de simulação. Essa variável **é bloqueada em produção**.

## Análise e score com IA (Fase 5)

Cada influenciador recebe um **score de 0 a 100**, uma **categoria** (alto ≥ 70, médio 40–69, baixo < 40), uma **justificativa** e uma **prioridade** para prospecção.

| Parte | Como é calculada |
|---|---|
| **Métricas (40%)** | Determinístico, **só com dados reais**: seguidores na faixa ideal da agência, engajamento comparado à referência da faixa (nano 4%, micro 2,5%, médio 1,5%, macro 1,2%, mega 1%) e atividade (posts por semana e último post). Sem dado, o componente é ignorado. Sem nenhum dado, o score de métricas é nulo. |
| **IA (60%)** | Claude avalia aderência aos nichos prioritários (35%), potencial comercial (30%), qualidade do conteúdo (20%) e segurança de marca (15%), com base em bio, legendas e métricas. A saída é **validada por esquema** (JSON). |
| **Regras da agência** | Perfis **exclusivamente** de nichos despriorizados (ex.: só fitness) recebem −40% e ficam limitados a baixo potencial. Fitness misturado com lifestyle não é penalizado. Risco de marca limita o perfil a baixo potencial. Todo ajuste aparece na justificativa. |
| **Prioridade** | 85% do score + bônus por post recente, e-mail público e engajamento acima da referência. É a ordem padrão da tabela. |

Também ficam registrados: nichos detectados, avaliação de audiência e de potencial comercial, pontos fortes e de atenção, e **destaques de conteúdo** (que serão usados para personalizar as mensagens na Fase 6).

O idioma e a localização inferidos só preenchem campos **não informados manualmente**. A localização exige **evidência explícita** (o trecho fica salvo). **Gênero nunca é inferido.**

**Como usar:**
- Perfil → **Analisar com IA** ou **Reanalisar**, de forma imediata.
- Lista → **Analisar pendentes** ou a ação em massa **Analisar com IA**: os perfis vão para a fila e o worker processa.
- Perfis novos da **descoberta por hashtag** entram na fila automaticamente.
- Atalhos **Melhores candidatos** e **Sem análise**. Na sessão de descoberta, há um link para os perfis que atendem aos nichos e países da busca.

**Controle de custos:**
- Perfil sem bio, posts e métricas → **nenhuma chamada**.
- Entrada idêntica à da última análise (dados + regras da agência + modelo + prompt) → **resultado reaproveitado** sem custo. "Reanalisar" força uma nova chamada.
- O prompt de regras fica em **cache** na Anthropic. Só 12 legendas (até 400 caracteres cada) são enviadas por perfil.
- **Toda chamada** (inclusive erros e recusas) é registrada em `ai_usage` com tokens e custo estimado. O consumo do mês aparece em Configurações.
- `AI_MONTHLY_BUDGET_USD` define um teto mensal: ao atingir, as análises param.
- `AI_MODEL` / `AI_EFFORT` trocam o modelo e a profundidade. O padrão é Claude Opus 5.5 com esforço `medium`.

**Robustez:**
- Recusa por política → **fallback** automático no servidor da Anthropic (`fallbacks: "default"`).
- Limite de requisições ou indisponibilidade → volta para a fila em 5 min.
- Chave inválida → erro claro.
- Bios e legendas são tratadas como **dados não confiáveis**: o prompt manda ignorar instruções escondidas nelas.

**Testes:** o cálculo e o serviço são testados com um analisador simulado. A integração com o SDK é testada interceptando o HTTP, o que confere modelo, esforço, esquema, fallback, cache e que a chave só vai no cabeçalho. No navegador, o teste usa `ANTHROPIC_BASE_URL` apontando para um servidor local de simulação. **Ainda não foi testado contra a API real.**

## Campanhas de prospecção (Fase 6)

### 6.0: pipeline de status
Os novos status foram **acrescentados** ao enum, sem renomear nem apagar nada. Na tela, aparecem assim: Descoberto, Analisado, Aprovado, Rejeitado, Abordagem preparada, Aguardando envio, Contatado, Follow-up necessário, Respondeu, Interessado, Não interessado e Convertido.
- `pending_analysis` é legado: aparece como "Descoberto" e continua no histórico.
- A análise com IA move o perfil de "Descoberto" para "Analisado".
- O login da Meta pede `instagram_manage_insights`, exigido pela Business Discovery.

### 6.1: configuração dinâmica
- **O que se define:** meta de perfis **qualificados**, hashtags e filtros vindos de um **registro extensível** (`src/lib/campaigns/filter-registry.ts`): seguidores, engajamento, nichos (sugeridos ou livres), países (ISO) e idiomas (ISO 639-1).
- **Filtro novo** no futuro = uma entrada nova no registro, sem migration.
- **Controle do usuário:** criar gera **rascunho**, editar não muda o estado e o limite diário de contatos não tem padrão.

### 6.2: execução em segundo plano
- **Só você inicia.** A confirmação mostra Instagram conectado, IA, cota de hashtags e **impacto de custo** (custo médio real por análise e teto mensal).
- **O orquestrador (worker)**, a cada passo:
  1. cria sessões de descoberta com a **conta Instagram conectada (OAuth)**;
  2. vincula os perfis encontrados à campanha, sem duplicar e com sessão e hashtag de origem;
  3. coloca os não analisados na fila de IA (cada perfil é analisado **uma vez**, mesmo em várias campanhas);
  4. reavalia a qualificação.
- **Qualificação:** "qualificado" (passa em todos os filtros), "não atende" (com os filtros que falharam) ou **"a confirmar"** (dado indisponível: nicho livre, idioma não detectado ou localização sem evidência). Só os qualificados contam para a meta.
- **Encerramento:** **concluída** ao atingir a meta (encerra buscas e análises pendentes da campanha). **Esgotada** quando as fontes acabam. Com "reler posts recentes a cada N horas", a campanha continua (útil durante a noite).
- **Pausar, retomar e cancelar** a qualquer momento, com o progresso salvo. Um erro da Meta (token, App Review) **pausa** a campanha com o motivo.
- **Robustez:** a reserva com `SKIP LOCKED` permite vários workers. Um worker que cai é substituído quando a reserva vence (2 min), e a busca retoma do cursor salvo.
- As sessões de campanha aparecem em Descoberta como "Controlada pela campanha". A **descoberta avulsa** segue igual.

### 6.3: país, orçamento de IA, reabertura e atividade
- **País (Brasil):** com evidência de Brasil (localização na bio, legenda ou informada por você), o perfil **atende**. Com outro país identificado, **não atende**. Sem evidência, fica **"a confirmar"**. O idioma português **não** define a nacionalidade, e a IA não pode afirmar um país sem citar a evidência; sem ela, o país inferido é descartado.
- **Teto mensal de IA** em Configurações → IA (tem prioridade sobre `AI_MONTHLY_BUDGET_USD`; toda alteração é auditada). O bloqueio é **preventivo**: antes de cada análise, soma o gasto do mês com a estimativa da próxima chamada (a maior entre a média real recente e o preço público para 4.000 tokens de entrada e 1.500 de saída). Se o limite for ultrapassado, nada é chamado. Os perfis continuam na fila **sem erro** e são tentados de novo a cada hora. A campanha mostra o motivo, e Configurações mostra um aviso. Análises válidas continuam sendo reaproveitadas.
- **Reabrir campanha** (concluída ou esgotada), com confirmação em duas etapas:
  - **Concluída:** exige uma nova meta, maior que o número de qualificados.
  - **Esgotada:** exige hashtags novas ou releitura.
  - **Preservado:** histórico, vínculos, decisões e sessões anteriores. Perfis não são duplicados nem reanalisados.
  - **Novas fontes:** só as hashtags novas abrem uma sessão nova.
  - **Auditoria:** `campaign.reopen` e `campaign.reopen_details` registram a meta anterior e a nova e as hashtags adicionadas.
  - **Requisito:** a conta do Instagram precisa estar conectada.
- **Atividade (sem custo de IA):**
  - **Quando é verificada:** sempre que o perfil passa pela Business Discovery (descoberta, "Atualizar dados" ou "Verificar atividade", individual ou em massa).
  - **O que é registrado:** último post, frequência (pela amostra), classificação (Ativo, Inativo ou Dados insuficientes, com janela configurável em Configurações, padrão de 30 dias), fonte e data.
  - **Histórico:** cada verificação fica salva.
  - **Limites da Meta:** a fila respeita o limite de uso. Em "limite atingido", o perfil volta para a fila depois de 1 hora. Perfil privado ou sem dados públicos fica com o aviso, sem verificação inventada.
- **Stories:** a API não fornece Stories de outras contas, então o sistema mostra "Indisponível pela API". O **registro manual** (com descrição opcional) fica marcado como manual, vale por 24 h e entra no histórico e na auditoria.
- **Onde aparece:** cartão "Atividade e Stories" no perfil, coluna e filtro "Atividade" na lista, coluna na campanha e nos resultados da descoberta.

### Etapa A: versão simplificada (foco em prospecção orgânica)
- **"Campanhas" passou a se chamar "Prospecções"** em toda a interface (`/prospeccoes`; links antigos `/campanhas` redirecionam). O banco não mudou.
- **Menu:** Painel, Prospecções, Influenciadores, Mensagens (em breve) e Configurações. A descoberta avulsa e os relatórios saíram do menu. As buscas de cada prospecção continuam acessíveis pela página dela.
- **Formulário direto:** nome, hashtags, seguidores mínimos e máximos, engajamento mínimo, nichos, país e idioma. Em "Mais opções" ficam a **meta (agora opcional: sem meta, roda até esgotar as hashtags)**, a releitura e as anotações. Limite diário e diretrizes saíram da tela, mas valores já salvos são preservados.
- **Resultado em abas:** Qualificados, A confirmar, Não qualificados e Aguardando análise, com seguidores, engajamento, score, atividade, hashtag de origem e etapa.
- **6 etapas de status:** Descoberto, Analisado, Aprovado, Contatado, Respondeu e Descartado. Os valores antigos continuam no banco e no histórico e aparecem na etapa equivalente (ex.: "Interessado" aparece como "Respondeu"; o filtro "Respondeu" os inclui). Planilhas com rótulos antigos continuam importando com o valor exato.
- **"Rejeitar" virou "Arquivar"** (tira da lista e pode ser restaurado), para não confundir com a etapa "Descartado".
- **Painel:** indicadores de prospecção (descobertos, analisados, alto potencial, aprovados, contatados, taxa de resposta). Parcerias e interessados saíram.

### Etapa B: modelos de mensagem
- **Mensagens → Modelos:** cadastrar, editar, excluir (com confirmação), duplicar e escolher o **modelo padrão** de cada estilo e idioma. Pode haver vários modelos por estilo (Profissional, Casual, Estratégico) e idioma (pt, es, en), todos salvos no banco (`message_templates`, com RLS), sem mudar código. Toda alteração fica na auditoria, e o texto de um modelo excluído fica guardado nela.
- **Marcadores** (lista em `src/lib/messages/placeholders.ts`, clicáveis no editor):
  - **Dados do perfil:** `[[nome]]`, `[[usuário]]`, `[[nicho]]`, `[[cidade]]` e `[[seguidores]]`.
  - **Sua agência:** `[[agência]]` e `[[assinatura]]`.
  - **Personalizados pela IA na Etapa C:** `[[conteúdo recente]]` e `[[destaque do perfil]]`.
  - **Escrita:** acento, maiúsculas e separador não importam.
- **Validação:** marcador desconhecido (com sugestão, ex.: `[[nme]]` → `[[nome]]`), marcador vazio, colchete sem par, texto vazio ou acima de 2.000 caracteres impedem o salvamento. Avisos que não bloqueiam: modelo sem marcadores, mensagem longa e nome da agência ou assinatura vazios em Configurações.
- **Prévia** (no editor e na lista): com um exemplo fictício (sempre rotulado) ou com um perfil real da base.
  - Cada marcador mostra o valor real ou "sem dado", com o motivo. Nada é inventado.
  - Os marcadores de IA mostram em qual dado real a Etapa C vai se basear (ex.: a legenda do último post).
  - A prévia não chama a IA e não tem custo.

### Etapa C: personalização das mensagens
- **No perfil → "Preparar mensagens"** (ou pelo atalho na aba Qualificados da prospecção): uma mensagem por estilo, usando o **modelo padrão do idioma do perfil**. No diálogo dá para trocar o modelo de cada estilo ou marcar "Não usar". Se não houver padrão nesse idioma, o diálogo pede que você escolha.
- **O texto do modelo é mantido exatamente.** O sistema monta a mensagem e só troca os marcadores:
  - **Marcadores de perfil e agência:** preenchidos direto com os dados, sem IA e sem custo. `[[nicho]]` e `[[seguidores]]` saem no idioma do modelo.
  - **`[[conteúdo recente]]` e `[[destaque do perfil]]`:** uma única chamada ao Claude para os 3 estilos (esforço baixo), feita só se houver material público real (legendas ou análise). A IA devolve apenas o trecho e uma **citação literal** do material, e o sistema confere se a citação existe de verdade. Valores sem citação válida, longos demais ou com link, @menção ou quebra de linha são descartados.
  - **Sem dado:** o marcador fica no texto (ex.: `[[cidade]]`), aparece em vermelho, e o motivo fica registrado. Nada é inventado.
- **Custo:** o diálogo mostra antes se haverá chamada e qual a estimativa. O teto mensal é verificado **antes** da chamada; se estiver atingido, nenhuma chamada é feita e os marcadores de IA ficam sem dado, com aviso. Se nada mudou desde a última preparação, o resultado anterior é **reaproveitado sem custo** (a opção "Preparar de novo mesmo sem mudanças" força uma nova chamada). O uso é registrado em `ai_usage` (finalidade `messages`).
- **Rastreabilidade:** cada mensagem guarda o modelo usado, os marcadores sem dado e a origem de cada valor ("De onde veio cada dado"). As preparações anteriores ficam no histórico. **Nada é enviado.**

### Etapa D: revisão e contato (envio sempre manual)
- **Mensagens → Fila de abordagem:** Para revisar, Aprovadas (aguardando o seu envio), Enviadas e Qualificados sem mensagem. Cada item mostra a prospecção de origem e um aviso de "já contatado".
- **No perfil, para cada mensagem:**
  - **Editar** o texto.
  - **Aprovar esta** (uma por preparação). A aprovação é **bloqueada** enquanto houver `[[marcador]]` sem dado; aprovar leva o perfil para "Aprovado".
  - **Copiar texto**, **Abrir conversa** (`ig.me`) ou **Abrir perfil**.
  - **Marcar como enviada**, com o canal (Direct, resposta a Story, comentário ou outro) e a data. Isso cria o evento de contato vinculado à mensagem e à prospecção de origem e leva o perfil para "Contatado". Dois cliques simultâneos geram um único registro.
  - **Desfazer aprovação** ou **Descartar**. Uma mensagem já enviada fica como registro e não muda.
- **Contato duplicado:** se o perfil já foi contatado (por envio registrado ou por status marcado à mão), o perfil e o diálogo de preparação avisam e mostram **data, prospecção de origem, canal, mensagem usada e histórico**. Aprovar e marcar como enviada pedem **confirmação explícita**. A nova abordagem fica registrada como "Nova abordagem enviada", e a auditoria marca a confirmação.
- **Resposta recebida:** um registro manual, com anotação, leva o perfil para "Respondeu". Etapas nunca são rebaixadas.
- Nada é enviado pela plataforma: não há DM, comentário nem resposta a Story automáticos.

### Homologação (teste real)
Guia completo em [`docs/HOMOLOGACAO.md`](docs/HOMOLOGACAO.md). Ele cobre:
- a publicação no Supabase e no Railway (app e worker) a partir da branch `fase-6-prospeccao`;
- as variáveis de ambiente de cada serviço;
- o app da Meta e os custos;
- o roteiro do primeiro teste.

Em **Configurações → Instagram → Diagnóstico real da integração**, cada recurso da Meta é testado com a API oficial: conta, permissões, Business Discovery, cota e busca por hashtag (esta só com hashtag informada, porque gasta 1 vaga da cota). Quando algo falha, a tela mostra o código exato da Meta.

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
| 4 | Descoberta por hashtag no Instagram (Meta Graph API) | ✅ |
| 5 | Análise e score com IA (Claude) | ✅ |
| 6 | Prospecção inteligente: 6.0 status ✅ · 6.1 campanhas ✅ · 6.2 execução em segundo plano ✅ · 6.3 país, orçamento, reabertura e atividade ✅ · Versão 1: Etapa A (simplificação) ✅ · Etapa B (modelos) ✅ · Etapa C (personalização) ✅ · Etapa D (revisão e contato) ✅ | Em andamento |
| 7 | CRM de prospecção e campanhas | |
| 8 | Análises avançadas e relatórios | |
| Futura | Autenticação multiusuário (Supabase Auth) e equipe | Adiada |
