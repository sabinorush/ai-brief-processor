# AI Brief Processor

Projeto de estudo sobre **IA generativa em aplicações reais**: como integrar um LLM a um sistema
assíncrono sem perder tarefas, sem travar a interface e sem confiar cegamente na resposta do modelo.

A pessoa cria uma análise de briefing (título + texto livre), um worker processa o texto com um LLM em
segundo plano e a interface mostra o resultado estruturado assim que fica pronto, com o estado
(`PENDING → PROCESSING → COMPLETED/FAILED`) sempre visível.

O que este projeto explora:

- **Saída estruturada de LLM:** JSON Schema derivado do Zod e resposta revalidada antes de gravar.
- **Filas e confiabilidade:** BullMQ + Redis, retry com backoff, timeout, idempotência e recuperação de
  jobs travados.
- **Desenvolvimento com agentes de IA:** código escrito com Claude Code e Codex CLI, com revisão e
  testes ([como foi feito](#como-ferramentas-de-ia-foram-usadas-neste-desenvolvimento)).

As decisões e os trade-offs estão em [`DECISOES-DE-ARQUITETURA.md`](./DECISOES-DE-ARQUITETURA.md).

## Como rodar localmente

Pré-requisitos: Node.js 20+, Docker Desktop, uma `OPENROUTER_API_KEY` válida (gratuita, criada
em [openrouter.ai](https://openrouter.ai/keys) — não exige cartão de crédito).

O repositório é um **PNPM workspace** (`/packages/contracts`, `/backend`, `/frontend`) — uma
instalação na raiz resolve e vincula os três pacotes. Os comandos com `--filter` permitem operar
qualquer aplicação sem navegar entre pastas.

```bash
# 1. Infraestrutura (Mongo + Redis)
docker compose up -d

# 2. Instalação (raiz do repo)
cp .env.example backend/.env   # edite OPENROUTER_API_KEY com uma chave real
pnpm install

# 3. Processos (execute cada comando em um terminal, sempre a partir da raiz)
pnpm dev:api             # API em http://localhost:3001
pnpm dev:worker          # worker que processa a fila
pnpm dev:frontend        # UI em http://localhost:3000
```

Abra `http://localhost:3000`, clique em **Nova análise**, envie um briefing e acompanhe o
status mudar automaticamente até `COMPLETED` (ou `FAILED`, com a mensagem de erro, se a chave
do OpenRouter não for válida).

Para encerrar: `Ctrl+C` nos três terminais e `docker compose down`.

Se você editar algo em `/packages/contracts/src`, rode `pnpm build:contracts` (ou
`pnpm dev:contracts` para watch) — backend e frontend consomem o `dist/` compilado do pacote,
não o TypeScript fonte diretamente. Para validar o projeto inteiro, use `pnpm check`.

## Arquitetura

```
React UI (Next.js) → Fastify API → MongoDB (grava PENDING)
                                  → BullMQ (enfileira job, jobId = brief._id)
                                                ↓
                                         Worker (processo separado)
                                                ↓
                                    OpenRouter (Structured Outputs)
                                                ↓
                                   valida com Zod → grava COMPLETED/FAILED no MongoDB
```

O frontend faz **polling** (a cada 3s) da análise em `PENDING`/`PROCESSING`, parando assim que
o status vira `COMPLETED` ou `FAILED`. A lista (`/`) também faz polling enquanto houver itens
`PENDING`/`PROCESSING`.

```
/packages/contracts       contratos executáveis Zod compartilhados entre front e back
  /src                     inputs, DTOs de resposta, status, schema de erro padronizado
/frontend                 Next.js (App Router) + TypeScript + Tailwind
  /components/ui           componentes visuais genéricos
  /features/briefs         API, hooks e componentes coesos da feature
  /lib                     HTTP, polling e formatação sem conhecimento da feature
/backend
  /src
    /api
      build-server.ts      construção do Fastify (sem listen, testável sem infra real)
      error-handler.ts      contrato de erro único { code, message, details? }
      /routes               rotas REST como plugin Fastify (briefs.ts)
    /worker
      process-brief-job.ts  regra de processamento, com dependências injetadas
      index.ts               entrypoint: ciclo de vida do BullMQ Worker
    /domain                 schema de persistência do Mongo (não vaza pro resto do app)
    /services                mongo, fila (BullMQ/IORedis + funções de domínio), client LLM
docker-compose.yml          mongo + redis (infraestrutura mínima)
```

O `/domain` do backend guarda só o formato de persistência no Mongo (`_id: ObjectId`, `Date`);
os contratos que cruzam a fronteira HTTP (o que a API recebe e devolve) vivem em
`/packages/contracts` e
nunca referenciam Mongo — a conversão entre os dois acontece uma única vez, no repositório
(`toBriefDto`). Só `brief-repository.ts` importa `mongodb`; rotas e worker recebem/passam o id
como `string` puro (`isValidBriefId`/conversão para `ObjectId` acontecem dentro do repositório).

## Principais decisões técnicas e trade-offs

| Camada    | Escolha                                                                                                     | Por quê                                                                                                                                                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend   | Fastify + TypeScript                                                                                        | Leve, TypeScript-first, validação nativa combinando com Zod                                                                                                                                                                                                               |
| Fila      | BullMQ + Redis                                                                                              | "Fila real" com retry/backoff/stalled-job prontos, sem precisar emular infra AWS                                                                                                                                                                                          |
| Banco     | MongoDB (driver oficial, sem ORM)                                                                           | Documento com resultado aninhado; schema simples não justifica um ODM                                                                                                                                                                                                     |
| LLM       | OpenRouter, modelo fixo `nvidia/nemotron-3-super-120b-a12b:free` + Structured Outputs (`zodResponseFormat`) | Custo zero e sem exigir billing de quem for rodar o projeto; JSON Schema derivado do próprio schema Zod do resultado — uma única fonte de verdade. Ver seção "Integração com IA" para o motivo de fixar um modelo específico em vez do router aleatório `openrouter/free` |
| Frontend  | Next.js App Router, Client Components + polling                                                             | Estados interativos explícitos (loading/erro/polling) sem depender do backend durante o build                                                                                                                                                                             |
| Contratos | pacote `@brief-processor/contracts` com schemas Zod                                                         | Front e back executam a mesma validação e inferem os mesmos tipos de request/response/erro; `contracts` expressa melhor essa responsabilidade do que `shared` ou `types`                                                                                                  |

### Sobre o pacote `contracts`

`@brief-processor/contracts` compila para `dist/` (não é consumido como TypeScript fonte) — isso evita ter que
configurar `transpilePackages` no Next e mantém o `tsc` do backend simples, ao custo de exigir
um rebuild explícito quando o schema muda (`pnpm build:contracts`). A alternativa — resolver o
`.ts` fonte diretamente — foi descartada
porque o `tsc` do backend erra ao tentar emitir arquivo fora do `rootDir`, e adicionar
`transpilePackages`/`tsconfig` compartilhado entre três toolchains diferentes (tsx, tsc,
Turbopack) trocaria uma complexidade pequena e conhecida (rebuild manual) por uma maior e mais
frágil.

Conscientemente descartado (ver seção 2 do plano para detalhes): banco vetorial/RAG,
LocalStack/filas serverless emuladas, Dockerfiles de aplicação, autenticação/multi-tenant —
nenhum desses tem função no fluxo `briefing → JSON estruturado` do MVP.

## Processamento assíncrono e confiabilidade

Tudo abaixo foi **testado manualmente contra o worker real** (não é só código não verificado):

- **Timeout duro de 25s** na chamada ao LLM (OpenRouter). Testado forçando a conexão a travar (endereço
  não roteável): a chamada nunca fica pendurada, expira e o erro é tratado explicitamente.
- **Nunca fica `PROCESSING` para sempre.** Testado matando o processo do worker no meio de um
  job: o BullMQ detecta o job travado (_stalled job_) assim que um novo worker sobe, e ele
  retoma de onde parou.
- **Retry automático:** `attempts: 3` com backoff exponencial. Esgotadas as tentativas, o
  status vira `FAILED` com `error.message` legível (checado via `job.attemptsMade` no listener
  `failed`, só grava `FAILED` quando não há mais tentativas).
- **Resposta inválida do LLM:** Structured Outputs (`strict: true`) força aderência ao schema
  na origem; o worker **revalida com Zod** antes de persistir (defesa em profundidade — nunca
  confia cegamente na saída de um provider externo). Testado com JSON válido e inválido.
- **Transições de status protegidas:** toda escrita de status no Mongo (`brief-repository.ts`)
  exige o status de origem esperado no filtro da query (`{ _id, status: { $in: [...] } }`) e
  confere `matchedCount` antes de considerar a transição bem-sucedida. Um job atrasado ou
  duplicado nunca sobrescreve um resultado mais recente — testado via testes de integração
  contra um Mongo real (`brief-repository.test.ts`): um segundo `markBriefCompleted` sobre um
  brief já `COMPLETED` é rejeitado (retorna `false`) sem tocar no documento.
- **Idempotência:** `jobId = brief._id` evita duplicar o job em si; o guard acima cobre o resto
  (uma segunda execução do mesmo job não corrompe nada, mesmo sem o `jobId` ajudar).
- **Um bug real que essa proteção quase causou:** a primeira versão do guard tratava "brief não
  está `PENDING`" como "outra execução já está cuidando disso, pule" — mas como o BullMQ reusa o
  mesmo `jobId` em cada tentativa de retry, uma 2ª/3ª tentativa via o brief já `PROCESSING`
  (deixado pela 1ª tentativa) e pulava silenciosamente, sem chamar o LLM de novo. Isso _travava o
  brief em `PROCESSING` para sempre_. Encontrado
  rodando o fluxo de verdade (não só lendo o código), corrigido para só pular em estado terminal
  (`COMPLETED`/`FAILED`) e tratar `PROCESSING` como "essa é uma retentativa do meu próprio job,
  continue" — coberto por teste de regressão (`process-brief-job.test.ts`).
- **Retry manual:** `POST /briefs/:id/retry` só age sobre um brief `FAILED` (`409` caso
  contrário), reseta para `PENDING`, incrementa `retryCount` e reenfileira.
- **Mongo/Redis fora do ar:** se `POST /briefs` (ou o retry) não conseguir enfileirar o job —
  Redis indisponível, por exemplo — o brief é marcado `FAILED` em vez de ficar preso em
  `PENDING`. O enfileiramento tem um timeout de 5s (`services/queue.ts`) porque o `ioredis`
  (configurado com `maxRetriesPerRequest: null`, como o BullMQ recomenda para workers) fica
  reconectando indefinidamente em vez de rejeitar rápido — sem esse timeout, a compensação nunca
  seria acionada. Testado derrubando o container do Redis de verdade: resposta em ~5s com
  `FAILED`; ao subir o Redis de novo, `retry` recupera o brief normalmente.
- **Observabilidade (baseline):** logs estruturados em JSON com `jobId`, transições de status,
  duração da chamada ao LLM e mensagem de erro.

## Integração com IA

- Prompt com papel claro, instrução de formato explícita ("responda apenas com o JSON") e um
  exemplo mínimo de saída para reduzir alucinação/desvio de formato (`backend/src/services/llm.ts`).
- O JSON Schema enviado ao provider é derivado do `briefResultSchema` (Zod) via `zodResponseFormat`
  — o mesmo schema usado para revalidar a resposta e para tipar o restante do backend.
- Provider: [OpenRouter](https://openrouter.ai) (compatível com o SDK da OpenAI via `baseURL`),
  custo zero, sem exigir billing de quem for rodar o projeto.
- **Modelo fixo, não o router aleatório**: o OpenRouter oferece `openrouter/free`, um meta-router
  que sorteia entre dezenas de modelos gratuitos a cada chamada. Testei esse router com 4 chamadas
  reais contra um mesmo briefing de exemplo: 3 tiveram sucesso (2-6s, JSON coerente),
  1 falhou com `"invalid structured output JSON"` — não foi timeout, foi um modelo sorteado que
  não aderiu ao schema. O BullMQ teria reprocessado no retry automático, mas a variância de
  qualidade/latência entre chamadas idênticas não é aceitável para um comportamento previsível. Troquei
  para um modelo específico, `nvidia/nemotron-3-super-120b-a12b:free`, que declara suporte
  a `structured_outputs` e teve 4 sucessos em 4 chamadas de teste (6.8-10.6s, bem dentro do
  timeout de 25s). Isso elimina a variância de modelo mantendo custo zero.

## Contrato de erro

Toda resposta de erro da API segue o mesmo formato (`packages/contracts/src/api-errors.ts`):
`{ code, message, details? }`, com `code` estável (`VALIDATION_ERROR`, `NOT_FOUND`, `CONFLICT`,
`BAD_REQUEST`, `INTERNAL_ERROR`) para o cliente decidir o que fazer sem parsear a mensagem, que
é só para humanos e pode mudar. Mensagens internas (erro real do Mongo/Redis/OpenRouter) nunca
saem do `INTERNAL_ERROR` genérico — ficam só no log do servidor. O frontend valida toda resposta
de erro contra `apiErrorSchema` antes de confiar nela.

## Testes

Testes focados nas fronteiras e peças de maior risco — não é busca por cobertura total, mas por
confiança nos comportamentos que podem corromper dado, quebrar o contrato HTTP ou travar um brief:

```bash
docker compose up -d mongo   # os testes de integração usam um Mongo real (banco separado)
pnpm test:backend
```

- `worker/process-brief-job.test.ts` — unitário, com repositório/LLM/logger totalmente fake
  (sem Mongo/Redis/rede). Cobre: payload inválido, brief inexistente, skip em estado terminal,
  guard de transição concorrente, retry do BullMQ (o bug descrito acima), caminho feliz e
  propagação de erro pro BullMQ retentar.
- `services/brief-repository.test.ts` — integração contra Mongo real (`brief_processor_test`),
  porque o que importa validar aqui é a semântica real da query (`$in` + `matchedCount`), não uma
  aproximação. Cobre as transições válidas e a rejeição de uma tentativa tardia sobre um brief
  já `COMPLETED`.
- `api/routes/briefs.test.ts` — 12 testes via `server.inject()`, sem rede/Redis/Mongo, cobrindo
  validação, contratos HTTP, compensação de fila, retry e ocultação de erros internos.
- frontend — Vitest + Testing Library cobrindo formulário e a mecânica de polling (backoff,
  cancelamento, erros fatais, refresh e parada em estado terminal).

## Formatação

Prettier configurado uma vez na raiz do workspace (`.prettierrc.json`, com o plugin de
ordenação de classes do Tailwind), valendo para todos os pacotes: `pnpm format` (aplica) e
`pnpm format:check` (só verifica, sem alterar).

## Limitações conhecidas e o que faria com mais tempo

Nenhum destes bloqueia o fluxo principal — são simplificações conscientes para manter o foco do estudo:

- **Autenticação/multi-tenant**, filtros e paginação na listagem, banco vetorial/RAG sobre
  histórico de análises.
- **DLQ formal** (hoje há retry + backoff, mas sem fila separada para jobs mortos) e **circuit
  breaker** para o provider de LLM.
- **SSE** no lugar do polling se atualização quase instantânea ou volume de consultas se tornarem
  relevantes. A evolução usaria Redis Pub/Sub para notificar a API, SSE até o navegador e MongoDB
  como fonte de verdade. WebSocket só se justificaria para comunicação realmente bidirecional.
- **Logs estruturados com correlação** (ex: pino), métricas, tracing distribuído, rate
  limiting e cache de respostas.
- **Dockerfiles de aplicação** (hoje só a infra sobe via `docker-compose`; apps rodam pelos
  scripts `pnpm dev:*`) e deploy em nuvem.
- **Deploy/CD**: CI valida formatação, lint, testes e build, mas deploy automatizado permanece fora
  do escopo. A aplicação roda localmente via `docker compose` e scripts `pnpm`.
- **Paginação na listagem**: sem volume de dados real para justificar, seria abstração sem uso
  visível neste escopo.
- **Interface formal de repositório/provedor de LLM** (`interface BriefRepository`,
  `interface BriefAnalyzer`): `processBriefJob` e as rotas já recebem essas dependências como
  parâmetros tipados — isso já é inversão de dependência na prática (é o que permite os testes
  unitários sem Mongo/Redis reais). Embrulhar isso numa interface formal não mudaria o
  comportamento, só adicionaria cerimônia sem necessidade concreta (YAGNI).
- Para escalar a **100 empresas/milhares de usuários**: múltiplas instâncias de worker
  (BullMQ já suporta concorrência horizontal nativamente), particionamento por tenant,
  dashboard de fila (Bull Board), rate limit por tenant, cache de resultados para briefings
  repetidos, e limite de tamanho/monitoramento de tokens por request.

## Como ferramentas de IA foram usadas neste desenvolvimento

Este projeto foi implementado com **Claude Code** (Claude Sonnet 5) orquestrando o
**Codex CLI** (OpenAI) para escrever o código:

- Para cada fase da implementação, o Codex CLI recebeu um prompt específico (escopo da fase,
  contrato de API/dados já decidido, restrições explícitas do que não fazer ainda) e
  implementou o código de forma autônoma.
- Claude Code revisou cada diff gerado, corrigiu bugs encontrados (ex.: um bug de escopo de
  TypeScript no `worker/index.ts` que quebrava o build; a exposição de portas do
  `docker-compose.yml` em todas as interfaces de rede em vez de só localhost), rodou os builds,
  e validou manualmente cada fase antes de commitar — incluindo testes reais via `curl`, um
  teste de UI de ponta a ponta em navegador real (Chrome), e simulações deliberadas de falha
  (timeout de rede real, matar o processo do worker no meio de um job, forçar execução
  duplicada) para provar as garantias de confiabilidade descritas acima, não apenas assumi-las
  pela leitura do código.
- **Validação end-to-end com chamada real:** na implementação inicial não havia uma chave de API
  real disponível, então o caminho de sucesso foi validado só por code review e testes unitários
  da validação Zod. Numa sessão posterior, com uma `OPENROUTER_API_KEY` real, `analyzeBrief` foi
  chamado repetidas vezes contra um briefing de exemplo — o que revelou a
  variância do router `openrouter/free` e motivou fixar `nvidia/nemotron-3-super-120b-a12b:free`
  (detalhes na seção "Integração com IA"). O fluxo completo (`PENDING → PROCESSING → COMPLETED`)
  está confirmado funcionando com chamadas reais à API.
- **Passo de arquitetura (Claude Code, sessão separada):** depois do fluxo principal pronto, uma
  revisão dedicada de clean code/clean architecture identificou e corrigiu: acoplamento do
  domínio ao driver do Mongo, rotas HTTP misturadas com wiring do servidor, contratos duplicados
  entre front e back, respostas de erro inconsistentes, e ausência de testes na lógica mais
  arriscada (transições de status). Cada mudança foi validada rodando a aplicação de verdade
  (não só `tsc`/lint) — foi assim, aliás, que o bug do retry travando em `PROCESSING` (descrito
  acima) foi encontrado: só apareceu testando o fluxo real contra o worker, não na leitura do
  código nem nos testes unitários com dependências fake.
