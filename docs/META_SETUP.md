# Configuração da Meta (Instagram Graph API)

Guia para ativar a **descoberta por hashtag** e o **Analisar perfil** com dados oficiais.
O mesmo conteúdo aparece no app em **Configurações → Instagram (Meta) → Guia de configuração**.

## 1. Conta profissional do Instagram
- No app do Instagram: Configurações → Tipo de conta e ferramentas → Mudar para conta profissional (Empresa ou Criador de conteúdo).
- Ligue essa conta a uma Página do Facebook (Meta Business Suite → Configurações → Contas do Instagram).
- A cota de hashtags é **por conta**. É essa conta que fará as consultas.

## 2. Criar o app no Meta for Developers
- developers.facebook.com → Meus apps → Criar app → tipo **Empresa (Business)**.
- Adicione os produtos **Instagram** (API com login do Facebook) e **Login do Facebook para Empresas**.
- URI de redirecionamento OAuth: `https://SEU-DOMINIO/api/integrations/meta/callback`. Precisa ser HTTPS e igual ao `APP_URL`.
- Copie o **ID do app** e a **Chave secreta** (Configurações → Básico).

## 3. Permissões e recursos
| Item | Para quê |
|---|---|
| `instagram_basic`, `instagram_manage_insights` | Dados da conta e Business Discovery (a documentação atual exige as duas) |
| `pages_show_list`, `pages_read_engagement` | Encontrar a conta Instagram ligada à Página |
| `business_management` | Páginas dentro de um Business Manager |
| **Instagram Public Content Access** | **Obrigatório** para a busca por hashtag |

Em modo de desenvolvimento, o app só funciona para quem tem papel no app. Para uso real, é preciso **acesso avançado via App Review**.

## 4. Verificação da empresa e App Review
1. Verificação da Empresa em business.facebook.com → Central de segurança.
2. Painel do app → Análise do app → peça acesso avançado a `instagram_basic`, `pages_read_engagement` e **Instagram Public Content Access**.
3. Descrição sugerida: *"Agência de marketing de influência usa a busca por hashtags para descobrir criadores de conteúdo públicos e avaliar parcerias comerciais. Mensagens são enviadas manualmente; não há automação de DMs."*
4. Vídeo curto: login, conexão da conta, busca por hashtag e lista de perfis.

Prazo típico: de alguns dias a algumas semanas. Até lá, use "Analisar perfil", o cadastro manual e a importação de planilhas.

## 5. Variáveis de ambiente
```
META_APP_ID=
META_APP_SECRET=
ENCRYPTION_KEY=        # openssl rand -base64 32
APP_URL=https://seu-dominio
```
Depois, vá em **Configurações → Instagram (Meta) → Conectar Instagram**.

**Alternativa sem login:** use um token de System User (Business Manager) em `META_ACCESS_TOKEN` e o ID da conta Instagram em `META_IG_USER_ID`. Esse token não expira a cada 60 dias.

## 6. Worker de descoberta
- **Railway:** serviço com o comando `npm run worker` e as mesmas variáveis de ambiente.
- **Servidor único / local:** `DISCOVERY_WORKER=inline` roda o worker dentro do app.
- Pode parar e reiniciar a qualquer momento: o progresso (cursores e fila de candidatos) fica no banco.

## Limites oficiais (e como o sistema lida com eles)
- **30 hashtags diferentes por conta a cada 7 dias** (janela móvel). Repetir uma hashtag já consultada na janela não gasta vaga. As hashtags acima do limite **aguardam automaticamente** e a busca retoma sozinha.
- **Os posts da busca por hashtag não informam o autor.** Os candidatos vêm das @menções nas legendas, por isso o rendimento por hashtag varia.
- `recent_media` cobre só as **últimas 24h**. `top_media` traz os posts mais populares.
- **Business Discovery** só funciona para contas Business/Creator. Contas pessoais aparecem como "sem dados públicos" e não são salvas.
- **Limite de requisições:** o sistema lê os cabeçalhos de uso da Meta e desacelera a partir de 80%. Se receber bloqueio, espera 1h e retoma.
- **Localização e gênero** não existem na API. Os filtros de nicho e país valem depois da análise com IA.
- **DM fria automática não é permitida:** o envio é sempre manual.
