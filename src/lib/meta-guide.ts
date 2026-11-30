/** Conteúdo do guia de configuração da Meta (usado na página do app e espelhado em docs/META_SETUP.md). */
export type GuideStep = { title: string; items: string[]; note?: string };

export const META_GUIDE: GuideStep[] = [
  {
    title: "1. Conta profissional do Instagram",
    items: [
      "No app do Instagram: Configurações → Tipo de conta e ferramentas → Mudar para conta profissional (Empresa ou Criador de conteúdo).",
      "Ligue essa conta a uma Página do Facebook (Meta Business Suite → Configurações → Contas do Instagram, ou pelo próprio Instagram em Central de Contas).",
    ],
    note: "A API oficial só funciona com contas profissionais ligadas a uma Página. É essa conta que fará as consultas — a cota de hashtags é por conta.",
  },
  {
    title: "2. Criar o app no Meta for Developers",
    items: [
      "Acesse developers.facebook.com → Meus apps → Criar app → tipo Empresa (Business).",
      "Adicione os produtos Instagram (configuração da API com login do Facebook) e Login do Facebook para Empresas.",
      "Em Login do Facebook → Configurações, adicione o URI de redirecionamento OAuth válido: https://SEU-DOMINIO/api/integrations/meta/callback (precisa ser HTTPS e igual ao APP_URL).",
      "Em Configurações do app → Básico, copie o ID do app e a Chave secreta do app.",
    ],
  },
  {
    title: "3. Permissões e recursos necessários",
    items: [
      "instagram_basic e instagram_manage_insights — ler dados da sua conta e usar Business Discovery (dados públicos de outros perfis).",
      "pages_show_list e pages_read_engagement — encontrar a conta Instagram ligada à sua Página.",
      "business_management — necessário quando a Página está num Business Manager.",
      "Recurso “Instagram Public Content Access” — OBRIGATÓRIO para a busca por hashtag (ig_hashtag_search, top_media, recent_media).",
    ],
    note: "Em modo de desenvolvimento, o app funciona apenas para pessoas com papel no app (administradores/testadores). Para uso real é preciso acesso avançado via App Review.",
  },
  {
    title: "4. Verificação da empresa e App Review",
    items: [
      "Faça a Verificação da Empresa em business.facebook.com → Configurações → Central de segurança (documentos da empresa).",
      "No painel do app → Análise do app → Permissões e recursos: peça acesso avançado a instagram_basic, pages_read_engagement e Instagram Public Content Access.",
      "Descreva o uso: “Agência de marketing de influência usa a busca por hashtags para descobrir criadores de conteúdo públicos e avaliar parcerias comerciais. Mensagens são enviadas manualmente; não há automação de DMs.”",
      "Grave um vídeo curto mostrando: login, conexão da conta, busca por hashtag e a lista de perfis encontrados.",
    ],
    note: "A análise costuma levar de alguns dias a algumas semanas. Até a aprovação, você pode usar “Analisar perfil”, cadastro manual e importação de planilhas.",
  },
  {
    title: "5. Configurar o servidor",
    items: [
      "META_APP_ID e META_APP_SECRET — do passo 2.",
      "ENCRYPTION_KEY — gere com: openssl rand -base64 32 (os tokens ficam criptografados no banco).",
      "APP_URL — endereço público HTTPS do app (ex.: https://prospecta.suaagencia.com).",
      "Reinicie o app e vá em Configurações → Instagram (Meta) → Conectar Instagram.",
    ],
    note: "Alternativa sem login: um token de System User do Business Manager em META_ACCESS_TOKEN + o ID da conta Instagram em META_IG_USER_ID. Esse token não expira a cada 60 dias.",
  },
  {
    title: "6. Rodar o worker de descoberta",
    items: [
      "As buscas rodam em segundo plano. No Railway, crie um serviço com o comando: npm run worker (mesmas variáveis de ambiente).",
      "Num único servidor (ou localmente), defina DISCOVERY_WORKER=inline para o worker rodar junto com o app.",
      "O worker é seguro para parar e reiniciar: o progresso fica salvo no banco.",
    ],
  },
];

export const META_LIMITS: string[] = [
  "Máximo de 30 hashtags DIFERENTES por conta a cada 7 dias (janela móvel). Repetir uma hashtag já consultada na janela não gasta vaga. Hashtags acima do limite aguardam automaticamente.",
  "Os posts retornados pela busca por hashtag NÃO informam o autor. Os candidatos vêm das @menções nas legendas — por isso o rendimento por hashtag varia.",
  "“Posts recentes” cobre apenas as últimas 24 horas; “Em destaque” traz os posts mais populares.",
  "Business Discovery (dados do perfil) só funciona para contas Business/Creator. Contas pessoais ou privadas aparecem como “sem dados públicos” e não são salvas.",
  "Localização e gênero não existem na API. Os filtros de nicho e país da busca passam a valer depois da análise com IA.",
  "Mensagens diretas automáticas (DM fria) não são permitidas pela Meta — o envio é sempre manual.",
];
