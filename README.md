# Plan Obras

Visualizador IFC e gestão de obras para desktop (Windows), no estilo do Trimble Connect. Roda 100% local: nada sai do computador.

## O que faz

- **Projetos:** criar, editar, arquivar, excluir, favoritar, capa, exportar/importar (pasta `.planobras`) e registro de atividade.
- **Explorador de IFCs:**
  - pastas e subpastas; upload por arrastar e soltar ou por botão;
  - conversão em segundo plano com progresso; versões (v1, v2…);
  - mover, renomear, baixar o original, reprocessar;
  - **modelos federados** (vários IFCs abertos juntos).
- **Visualizador 3D (ThatOpen / Three.js):**
  - navegação estilo Trimble: gira no ponto clicado, zoom no cursor, pan, inércia, caminhar (WASD), perspectiva/ortográfica, roda de navegação, vistas padrão;
  - resolução adaptativa durante o movimento;
  - seleção por clique, por Ctrl e por janela;
  - **seleção de conjunto** (montagem): o clique seleciona o conjunto inteiro. Cada IFC tem sua regra: agregação do IFC (IfcElementAssembly), um parâmetro (ex.: `Tekla Common.Assembly mark`) ou desligado. Na mesma tela ("Conjuntos e peças por IFC") se escolhe o parâmetro que identifica a peça (ex.: `Tekla Common.Part mark`), usado nas propriedades e listas;
  - propriedades (atributos, Psets, Qtos); árvore de objetos espacial, por pavimento, categoria, tipo ou organizada por até 5 parâmetros do IFC (ex.: Assembly mark → categoria), recolhida por padrão (opção "ao abrir" no menu ⋮), virtualizada;
  - ocultar, isolar, transparência, desfazer/refazer;
  - filtros por qualquer parâmetro (E/OU, salvos, exportar CSV) e colorir por parâmetro com legenda;
  - cortes: planos X/Y/Z, plano livre, caixa de corte, planta por pavimento;
  - régua estilo Trimble: encaixe em vértice, ponto médio, aresta e face, linha ao vivo, reta automática perto de um eixo (Shift força), ΔX/ΔY/ΔZ; área e ângulo; marcações (linha, seta, nuvem); textos presos no modelo;
  - vistas salvas com miniatura e apresentação.
- **Construído (por IFC):** status criados pelo usuário em cada IFC (além dos 3 padrão), com cor e peso no avanço; somador de parâmetro por status (ex.: peso construído), com o parâmetro escolhido por IFC; lista de conjuntos (montagens) com status de montagem e contador de montados, conforme a regra de conjunto de cada IFC; status por elemento (não iniciado / em execução / construído, com data e observação), colorir por status e avanço físico por pavimento, categoria ou modelo (quantidade ou volume). O status vale para todas as versões do IFC, porque fica guardado pelo GlobalId.
- **Cronograma 4D:**
  - importar MS Project (XML) ou CSV, ou editar as tarefas na tela;
  - Gantt; vincular elementos por seleção, por regra de filtro ou por parâmetro igual ao código da tarefa;
  - simulação 4D com play; planejado × real;
  - botão direito → "Adicionar ao cronograma 4D…" (tarefa nova, subtarefa ou existente; a situação vem do status de execução dos objetos);
  - Gantt expandido estilo MS Project: grade editável (nome, duração, início, término, predecessoras), dependências TI/II/TT/IT com defasagem, reagendamento em cadeia, tarefas-resumo, caminho crítico, arrastar barras e criar dependência arrastando entre barras, Insert/Delete/Alt+Shift+→/Ctrl+F2; objetos atrelados com troca de status;
  - importação do MS Project traz as dependências (PredecessorLink).
- **Tema claro e escuro** (ou seguir o Windows).

## Usar

- Instalador: `release/PlanObras-Setup-x.y.z.exe`. Sem instalar: `release/PlanObras-portable-x.y.z.exe` ou `release/win-unpacked/Plan Obras.exe`.
- Os dados ficam em `Documentos\PlanObras` (dá para trocar em Configurações). Para backup, copie essa pasta.
- Duplo clique num `.ifc` no Windows (com o app instalado) abre o app e pergunta em qual projeto importar.
- CSV de cronograma: colunas `codigo; nome; inicio; fim; pai`, com datas em `AAAA-MM-DD` ou `DD/MM/AAAA`.

## Desenvolvimento

| Comando | O que faz |
|---|---|
| `npm install` | Instala as dependências. Na primeira vez, rode também `node node_modules/electron/install.js` |
| `npm run dev` | App em modo desenvolvimento, com recarregamento automático |
| `npm run typecheck` | Checa os tipos TypeScript |
| `npm test` | Testes unitários (filtros, cronograma, 4D, avanço). No Windows, rode com o caminho `C:\` maiúsculo |
| `npm run build` e `node tests/e2e/features.mjs <ifc> <pasta-prints> <pasta-temp>` | Teste ponta a ponta com IFC real |
| `npm run dist` | Gera o instalador e o portátil em `release/` |

Outros testes ponta a ponta em `tests/e2e/`:
- `big.mjs`: IFC grande, tempos e FPS;
- `repo.mjs`: pastas, versões, federado e persistência;
- `packaged.mjs`: o app empacotado;
- `panels.mjs`: prints dos painéis.

Os testes usam uma pasta de dados temporária (`PLANOBRAS_DATA_DIR` / `PLANOBRAS_USER_DATA`) e nunca a pasta real.

### Estrutura

- `src/main`: processo principal.
  - `db.ts`: SQLite com `node:sqlite`.
  - `repo.ts`: arquivos, versões, exportar/importar.
  - `queue.ts` + `convert-worker.ts`: fila de conversão IFC → Fragments em `worker_threads`.
  - `ifc-index.ts`: índice de propriedades lido com web-ifc.
  - `ipc.ts`; protocolo `planobras://` para servir os arquivos convertidos.
- `src/preload`: API segura (`window.api`).
- `src/shared/types.ts`: tipos compartilhados.
- `src/renderer/src`:
  - `pages/`: Projetos, Projeto, Visualizador.
  - `viewer/engine.ts`: motor 3D (navegação, seleção, visibilidade, cortes, medições).
  - `viewer/store.ts`: estado visual (cores, status, 4D).
  - `viewer/panels/`: painéis laterais.
  - `model/`: lógica pura com testes.
  - `styles.css`: tokens de cor dos temas.

## Trocar o logo

1. Substitua `build/icon.png` (1024×1024, de preferência com fundo transparente).
2. Substitua o desenho em `src/renderer/src/components/Logo.tsx`.
3. Rode `npm run dist`.
