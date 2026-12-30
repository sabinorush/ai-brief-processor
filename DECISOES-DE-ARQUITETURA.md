# Decisões de arquitetura

## Contexto e objetivo

Este documento consolida uma revisão técnica do frontend, backend, processamento assíncrono e
contratos compartilhados. O projeto é um estudo de IA generativa em escala de MVP; portanto, as decisões abaixo
priorizam correção, clareza e capacidade de explicar trade-offs, sem introduzir infraestrutura ou
abstrações que ainda não resolvem um problema concreto.

O fluxo atual é:

```text
Next.js -> Fastify -> MongoDB (PENDING) -> BullMQ/Redis -> worker -> OpenRouter
   ^                                                        |
   +---------------- polling <- MongoDB (estado/result) <----+
```

## Parecer executivo

A arquitetura atual é adequada ao tamanho do projeto e está bem separada. Há decisões especialmente
boas: contratos Zod compartilhados, isolamento do `ObjectId` no repositório, worker com dependências
injetáveis, transições de status condicionais, processamento assíncrono real, retry com backoff e
polling encapsulado em hooks.

Não recomendamos uma reescrita para Clean Architecture “por camadas” nem a adoção imediata de CQRS,
Event Sourcing, Redux, uma máquina de estados externa ou uma DLQ formal. Esses padrões aumentariam a
superfície do projeto sem benefício proporcional neste momento.

As melhorias de maior retorno são:

1. tornar a finalização de jobs esgotados recuperável quando o Mongo estiver indisponível;
2. definir retenção dos jobs no Redis;
3. fortalecer o contrato de `BriefDto` por status;
4. criar poucos testes de API, polling e schemas, concentrados nas fronteiras de maior risco;
5. separar as conexões Redis do produtor HTTP e do worker.

## Decisões mantidas

### Monorepo PNPM com pacote `contracts`

**Decisão:** manter os três workspaces (`packages/contracts`, `backend` e `frontend`) e Zod como fonte única dos
contratos HTTP.

**Motivo:** evita duplicação de tipos e valida os dados em runtime, o que tipos TypeScript isolados
não fazem. Consumir o `dist` de `contracts` também mantém simples a configuração de Next.js e `tsc`.

**Custo aceito:** alterações em `packages/contracts/src` exigem recompilar o workspace. Para este projeto, o
`postinstall` e o comando documentado tornam o custo explícito e pequeno.

### Fastify, MongoDB sem ODM e BullMQ

**Decisão:** manter Fastify, o driver oficial do MongoDB e BullMQ/Redis.

**Motivo:** o domínio e as consultas são pequenos; um ODM não acrescentaria valor claro. BullMQ já
entrega retry, backoff, identificação de job e recuperação de jobs travados, demonstrando uma fila
real sem simular serviços de nuvem.

### Polling em vez de SSE ou WebSocket

**Decisão:** manter polling enquanto a atualização de status for o único requisito de tempo real.

**Motivo:** a latência de alguns segundos é aceitável e o mecanismo já possui cancelamento, backoff e
parada em estado terminal. SSE passa a ser atraente se latência quase instantânea, grande volume de
polls ou eventos incrementais se tornarem requisitos. WebSocket só se justifica com comunicação
bidirecional.

### Injeção de dependências estrutural no worker

**Decisão:** manter `ProcessBriefJobDeps` e funções injetadas em vez de um contêiner de DI.

**Motivo:** o núcleo do worker já pode ser testado sem Mongo, Redis ou rede. Um framework de DI ou
classes para cada caso de uso adicionaria cerimônia. Ports formais passam a ter valor se eliminarem
efeitos colaterais de imports ou se surgir uma segunda implementação real.

### Modelo de estado explícito

**Decisão:** manter `PENDING -> PROCESSING -> COMPLETED/FAILED`, com transições condicionais no
repositório.

**Motivo:** filtros pelo estado de origem e verificação de `matchedCount` protegem contra execuções
duplicadas e resultados atrasados. O retry em um documento `PROCESSING` deve continuar sendo tratado
como nova tentativa do mesmo job; apenas estados terminais podem ser ignorados.

## Revisão do backend

### Pontos fortes

- `brief-repository.ts` concentra persistência, conversão de `ObjectId` e guards de transição.
- `process-brief-job.ts` contém a orquestração testável; `worker/index.ts` concentra o ciclo de vida.
- `llm.ts` usa timeout, Structured Outputs e revalidação Zod antes de persistir.
- rotas recebem dependências tipadas e usam um contrato de erro uniforme.
- nomes como `markBriefProcessing`, `resetBriefForRetry` e `enqueueBriefProcessing` comunicam a
  intenção melhor do que nomes genéricos de CRUD.

### Melhorias recomendadas

#### 1. Recuperação da transição final para `FAILED` — prioridade alta

Hoje, depois que as tentativas acabam, o listener `failed` do worker atualiza o Mongo. Se o Mongo
estiver indisponível exatamente nesse momento, o erro é registrado, mas o brief pode permanecer
`PROCESSING`. Uma DLQ separada não resolve automaticamente esse dual state.

Opção proporcional recomendada: criar um reconciliador idempotente que procure jobs BullMQ em estado
`failed` e briefs antigos ainda `PROCESSING`, repetindo `markBriefFailed`. Ele pode rodar no startup e
periodicamente no próprio processo do worker. Antes de implementar, devem ser definidos a idade
mínima, o lote e a política para não disputar com jobs ativos.

Em produção com SLA mais rígido, a finalização pode virar um job persistente próprio ou um workflow
durável. Isso não é necessário no escopo atual, mas o risco deve permanecer documentado.

#### 2. Retenção explícita no BullMQ — prioridade alta

Definir `removeOnComplete` por idade e/ou quantidade e reter falhas por mais tempo, também com limite.
Sem essa política, jobs concluídos e falhos podem crescer indefinidamente no Redis.

Uma configuração inicial razoável para discussão é manter algumas centenas de sucessos por até um
dia e falhas por vários dias. Os números devem ser tratados como configuração operacional, não regra
de domínio.

#### 3. Conexões Redis por papel — prioridade média

O worker precisa de `maxRetriesPerRequest: null`, conforme a recomendação do BullMQ. O produtor usado
pela API, porém, deve falhar rápido. O timeout atual limita o tempo observado pela requisição, mas não
cancela necessariamente a operação Redis subjacente.

Recomendação: uma factory de conexões com configurações separadas para producer e worker. Isso torna
a intenção explícita e reduz operações pendentes após timeout.

#### 4. Application Service para criação e retry — prioridade média

As rotas hoje coordenam persistência, enqueue e compensação. Se novos transportes ou regras surgirem,
extrair `createBriefAndEnqueue` e `retryBriefProcessing` para uma camada de aplicação reduzirá
duplicação e permitirá testar o fluxo sem Fastify.

Não é necessário criar uma classe por caso de uso. Duas funções, com dependências estruturais
injetadas, preservam o estilo atual.

#### 5. Imports com efeitos colaterais — prioridade média

`queue.ts` cria conexão e fila ao ser importado. Isso reduz o isolamento prometido por
`buildServer()` em testes com `server.inject()`. Uma composition root/factory lazy permitiria montar
servidor, repositório e fila explicitamente. Esta é uma justificativa concreta para ports como
`BriefRepository` e `BriefQueue`; não há necessidade de interfaces para todos os módulos.

### Consistência Mongo + fila

A gravação no Mongo e o enqueue são um dual write. A compensação atual cobre a falha observada no
enqueue, mas não um crash entre as duas operações.

O Transactional Outbox é a solução mais robusta: a criação e um evento de outbox são gravados na
mesma transação, e um relay publica o job. Entretanto, transações, coleção de outbox, relay e limpeza
são excessivos para este MVP. A decisão é manter a compensação e registrar como evolução. Um
reconciliador de briefs `PENDING` antigos oferece robustez intermediária com custo menor.

### Health checks

Tratar `/health` explicitamente como liveness. Caso o projeto seja implantado com orquestração,
adicionar `/ready` para verificar Mongo e Redis sem misturar os significados.

## Filas e DLQ

### Decisão atual: não adicionar uma DLQ formal

BullMQ já mantém jobs falhos para inspeção, o Mongo expõe o estado `FAILED` para o produto e há retry
manual. Para este projeto, retenção limitada, observabilidade e reconciliação do estado final trazem
mais confiabilidade do que copiar jobs para outra fila.

Uma DLQ deve ser adotada quando existir pelo menos um destes requisitos:

- replay/redrive operacional em lote;
- separação e análise de poison messages;
- auditoria ou retenção de falhas independente do Redis principal;
- múltiplos consumidores ou políticas diferentes por tipo de falha;
- alertas e SLA formais sobre falhas não processadas.

Se adotada, cada entrada deve conter ao menos `briefId`, erro sanitizado, número de tentativas,
`failedAt`, versão/tipo do job e modelo usado. O redrive deve preservar idempotência e impedir que uma
falha permanente entre em loop. DLQ não substitui a reconciliação Mongo/BullMQ.

### Classificação de falhas como evolução

Uma futura política pode distinguir erros transitórios (timeout, 429, indisponibilidade) de erros
permanentes (payload inválido ou incompatibilidade de schema). O primeiro grupo usa retry com
backoff; o segundo falha cedo e permanece disponível para diagnóstico. Antes de criar hierarquias de
erros, vale confirmar quais códigos o provider realmente retorna.

## Revisão do frontend

### Pontos fortes

- `http-client.ts` é genérico e `api.ts` contém as operações do domínio.
- `usePolling` centraliza temporização, abort, cleanup e backoff.
- `useBrief` e `useBriefs` traduzem o polling para estados discriminados da UI.
- os componentes têm responsabilidades pequenas e nomes declarativos.
- não há store global para estado que pertence às páginas; isso reduz complexidade.

### Melhorias recomendadas

#### 1. DTO discriminado por status — prioridade alta

O schema atual permite combinações semanticamente inválidas, como `COMPLETED` sem `result` ou
`FAILED` sem `error`. Modelar `BriefDto` como união discriminada em Zod torna esses estados
irrepresentáveis no frontend e em runtime:

```text
PENDING | PROCESSING -> sem resultado final
COMPLETED            -> result obrigatório
FAILED               -> error obrigatório
```

O tipo TypeScript deve continuar inferido do schema. A mudança precisa considerar dados históricos
eventualmente incompletos antes de ser aplicada.

#### 2. Contratos de fronteira mais precisos — prioridade média

- validar ids como ObjectId hexadecimal ou criar um tipo branded;
- validar datas como ISO datetime;
- restringir `apiErrorSchema.code` ao enum `ErrorCode`, em vez de qualquer string.

Essas validações tornam drift de API visível no ponto certo. O tipo branded só vale a pena se ids
forem confundidos com outras strings em mais lugares; a validação Zod já entrega a maior parte do
benefício.

#### 3. API de `usePolling` — prioridade baixa

O array manual `deps` e a supressão de `exhaustive-deps` exigem que o chamador lembre quais valores
fecham as callbacks. Hoje o uso está correto, mas a API permite closures obsoletas.

Alternativas: estabilizar callbacks com `useCallback`, armazenar callbacks atuais em refs internas
ou documentar explicitamente o contrato. Para apenas duas consultas, manter o hook atual documentado
é aceitável. Se cache compartilhado, invalidação, paginação ou mais mutations surgirem, TanStack Query
passa a ser uma substituição melhor do que expandir indefinidamente o hook próprio.

#### 4. Estados de recuperação — prioridade baixa

Expor o `reload` já retornado por `useBriefs` em um botão e informar que há nova tentativa automática.
No detalhe, um botão de tentar novamente durante erro transitório também melhora a previsibilidade.

### Componentização

A página de detalhe ainda é aceitável para o tamanho atual. Se crescer, componentes como
`BriefHeader`, `ProcessingState`, `FailurePanel` e `ResultSection` criam limites naturais. Não vale
extrair componentes que apenas movam poucas linhas sem responsabilidade ou comportamento próprios.

Redux ou Zustand não são recomendados agora. TanStack Query é uma evolução condicional para estado
de servidor; estado visual local deve continuar local.

## Estratégias e padrões discutidos

| Padrão                        | Decisão                       | Gatilho para adoção                                   |
| ----------------------------- | ----------------------------- | ----------------------------------------------------- |
| Application Service funcional | Adotar quando tocar nas rotas | Centralizar criação/retry e compensação               |
| Repository/Queue Ports        | Adotar seletivamente          | Remover imports eager e testar API sem infra          |
| Strategy/Adapter para LLM     | Aguardar                      | Segundo provider, fallback ou seleção por tenant      |
| Reconciler                    | Recomendado                   | Recuperar `PROCESSING`/`PENDING` órfãos e falha final |
| Transactional Outbox          | Não agora                     | Garantia forte de entrega entre Mongo e fila          |
| DLQ formal                    | Não agora                     | Redrive, auditoria, poison jobs ou SLA operacional    |
| TanStack Query                | Não agora                     | Cache, invalidação, paginação e mais consultas        |
| SSE                           | Não agora                     | Atualização imediata ou custo relevante de polling    |
| CQRS/Event Sourcing           | Não adotar                    | Complexidade incompatível com o domínio atual         |

## Estratégia de testes

Manter testes concentrados nos riscos, acrescentando:

- testes `server.inject()` para contrato de erro, enqueue com compensação e conflito de retry;
- testes do reconciliador e da retenção de jobs quando implementados;
- testes de schema para cada variante de status do `BriefDto`;
- testes de `usePolling` com fake timers: continuidade, parada terminal, backoff, abort e erro fatal;
- opcionalmente um único smoke test de navegador para o caminho criar -> acompanhar -> resultado.

Uma suíte E2E ampla não é necessária neste escopo. Os testes de integração do repositório devem
continuar usando Mongo real porque validam semântica de query e atomicidade, não apenas a interface.

## Validação executada em 2026-08-28

| Verificação                           | Resultado                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------- |
| `contracts`: build                    | Passou                                                                    |
| `contracts`: lint                     | Passou                                                                    |
| `backend`: build                      | Passou                                                                    |
| `backend`: lint                       | Passou                                                                    |
| `backend`: testes unitários do worker | 8/8 passaram                                                              |
| `backend`: testes de integração Mongo | Não executados: timeout no `beforeAll`, Mongo/Docker indisponível         |
| `frontend`: build de produção         | Passou                                                                    |
| `frontend`: lint                      | Passou                                                                    |
| formatação do código                  | Passou; o check global apontou somente `AGENTS.md`, arquivo de instruções |

O Vitest também emitiu um aviso de compatibilidade futura: `vitest.config.ts` usa sintaxe ESM, mas o
package do backend é carregado como CommonJS. Não quebra a suíte hoje; pode ser resolvido renomeando a
configuração para `.mjs`/`.mts` ou declarando ESM após validar o impacto no build.

Não foi possível repetir o fluxo ponta a ponta nesta revisão porque o daemon Docker não estava em
execução e, portanto, Mongo e Redis não estavam disponíveis. O README registra validações manuais
anteriores, mas elas não substituem o resultado desta execução.

## Ordem sugerida de evolução

1. Fortalecer o `BriefDto` e seus testes de contrato.
2. Configurar retenção BullMQ e separar conexões producer/worker.
3. Adicionar testes de rota com dependências fake.
4. Implementar reconciliação idempotente para estados órfãos.
5. Extrair Application Services ao modificar novamente os fluxos de criação/retry.
6. Reavaliar TanStack Query, SSE, Outbox e DLQ somente quando os gatilhos descritos aparecerem.

Essa ordem melhora garantias observáveis sem transformar um projeto
pequeno em uma arquitetura de produção hipotética.
