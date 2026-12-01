<div align="center">

# Plan Obras

**Visualizador IFC e controle de obra para Windows: modelo 3D, status de execução e cronograma 4D num app só.**

Roda 100% no seu computador, sem servidor e sem internet.

![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-green)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6)
![Electron](https://img.shields.io/badge/Electron-React%20%2B%20ThatOpen-47848F)
[![Baixar](https://img.shields.io/github/v/release/zukerblack/plan-obras?label=baixar&color=1f6feb)](https://github.com/zukerblack/plan-obras/releases/latest)

![Construído: status de execução de cada peça no 3D](docs/img/construido.png)

</div>

## Por que existe

Na obra, o modelo IFC, a planilha de avanço e o cronograma costumam morar em lugares diferentes. O Plan Obras junta os três:
- você abre os IFCs do projeto (estrutura, arquitetura, instalações) juntos;
- marca o que já foi executado peça por peça;
- liga as peças às tarefas do cronograma.

O avanço físico e o 4D saem direto do modelo. A navegação segue o padrão de visualizadores como o Trimble Connect: gira no ponto clicado, faz zoom no cursor e tem roda de navegação.

## Telas

### Projetos e arquivos
Cada projeto tem pastas de IFCs com versões (v1, v2…), vistas salvas e as tarefas com o avanço de cada uma.

![Página do projeto](docs/img/projeto.png)

### Visualizador 3D e árvore de objetos
- Árvore espacial, por pavimento, por categoria, por tipo ou organizada por qualquer parâmetro do IFC (até 5 níveis).
- Isolar, ocultar, transparência, cortes, caixa de corte e planta por pavimento.

![Visualizador com árvore de objetos por categoria](docs/img/visualizador.png)

### Cronograma 4D estilo MS Project
- Grade editável como uma planilha: é só digitar datas (`15/12/26`), durações (`5d`, `2s`) e predecessoras (`3;4II+2d`).
- Dependências TI/II/TT/IT com defasagem, reagendamento em cadeia, tarefas-resumo e caminho crítico.
- Arrastar barras e criar dependência arrastando de uma barra até outra.
- O % concluído vem do status das peças ligadas à tarefa.

![Gantt 4D com dependências e caminho crítico](docs/img/gantt-4d.png)

### Régua com encaixe
Encaixa em vértice, ponto médio, aresta e face. Perto de um eixo a linha fica reta sozinha (Shift força). Mostra a distância e ΔX/ΔY/ΔZ.

![Régua com encaixe e componentes X/Y/Z](docs/img/regua.png)

### Filtros e cor por parâmetro
Filtra por qualquer propriedade do IFC (E/OU), colore por valor com legenda editável e salva filtros e filtros de cor.

![Cor por parâmetro com legenda](docs/img/cor-por-parametro.png)

### Tema escuro e compartilhamento de configurações
Tema claro, escuro ou seguindo o Windows. Em **Configurações** dá para exportar um arquivo `.planobras-config.json` e importar em outro computador. Ele leva:
- preferências do app e das telas;
- filtros, filtros de cor e vistas salvas;
- regras de conjunto e status personalizados de cada IFC;
- o status de cada peça.

<p>
  <img src="docs/img/tema-escuro.png" width="49%" alt="Tema escuro">
  <img src="docs/img/configuracoes.png" width="49%" alt="Compartilhar configurações">
</p>

## Recursos

- **Projetos:**
  - criar, editar, arquivar, favoritar, capa e registro de atividade;
  - exportar e importar o projeto inteiro (pasta `.planobras`).
- **IFCs:**
  - arrastar e soltar;
  - conversão para Fragments em segundo plano;
  - versões;
  - modelos federados (vários IFCs abertos juntos);
  - deslocamento manual para alinhar arquivos.
- **Navegação:**
  - órbita no ponto clicado, zoom no cursor e pan;
  - caminhar (WASD), perspectiva e ortográfica, vistas padrão;
  - resolução adaptativa durante o movimento.
- **Seleção:**
  - por clique, Ctrl ou janela;
  - seleção de conjunto (montagem): pela agregação `IfcElementAssembly` ou por um parâmetro, como `Tekla Common.Assembly mark`.
- **Construído:**
  - status por peça, com data e observação;
  - status personalizados por IFC, com cor e peso no avanço;
  - avanço físico por pavimento, categoria ou modelo;
  - somatório de um parâmetro por status (ex.: peso montado);
  - o status fica guardado pelo **GlobalId**, então continua valendo nas novas versões do IFC.
- **Cronograma 4D:**
  - importa MS Project XML (com dependências) ou CSV;
  - liga peças às tarefas por seleção, por regra de filtro ou por parâmetro;
  - simulação 4D com play; planejado × real;
  - botão direito no 3D → "Adicionar ao cronograma 4D…".
- **Medições e marcações:** régua, área, ângulo, linha livre, seta, nuvem de revisão e textos presos ao modelo.
- **Vistas salvas:** câmera, cortes, visibilidade e cores, com miniatura e modo apresentação.

## Instalar

1. Baixe o instalador na [última versão](https://github.com/zukerblack/plan-obras/releases/latest) (ou gere com `npm run dist`):
   - `PlanObras-Setup-x.y.z.exe`: instalador com atalhos;
   - `PlanObras-portable-x.y.z.exe`: roda sem instalar.

   O instalador ainda não tem assinatura digital. Se o Windows mostrar "O Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo**.
2. Os dados ficam em `Documentos\PlanObras`. Dá para trocar a pasta em **Configurações**. Para backup, copie essa pasta.
3. Com o app instalado, duplo clique num `.ifc` abre o app e pergunta em qual projeto importar.

CSV de cronograma: colunas `codigo; nome; inicio; fim; pai`, com datas em `AAAA-MM-DD` ou `DD/MM/AAAA`.

## Desenvolvimento

Stack:
- **Desktop:** Electron, electron-vite e electron-builder.
- **Interface:** React 19, Tailwind 4 e zustand.
- **3D:** ThatOpen Components/Fragments, Three.js e web-ifc.
- **Banco:** SQLite (`node:sqlite`).

| Comando | O que faz |
|---|---|
| `npm install` | Instala as dependências. Na primeira vez, rode também `node node_modules/electron/install.js` |
| `npm run dev` | App em modo desenvolvimento, com recarregamento automático |
| `npm run typecheck` | Checa os tipos TypeScript |
| `npm test` | Testes unitários: filtros, agendamento (CPM), 4D, avanço, configurações. No Windows, rode com o caminho `C:\` maiúsculo |
| `npm run build` e `node tests/e2e/<teste>.mjs <ifc> <pasta-prints> <pasta-temp>` | Testes de ponta a ponta com um IFC real |
| `npm run dist` | Gera o instalador e o portátil em `release/` |

Os testes de ponta a ponta (`tests/e2e/`) controlam o app real pelo Chrome DevTools Protocol. Eles usam uma pasta de dados temporária (`PLANOBRAS_DATA_DIR` / `PLANOBRAS_USER_DATA`) e nunca a pasta real.

Os prints deste README são gerados por `tests/e2e/readme-shots.mjs` com o modelo público de exemplo `school_str.ifc` do repositório [ThatOpen engine_components](https://github.com/ThatOpen/engine_components).

### Estrutura

```
src/main/            processo principal
  db.ts              SQLite (node:sqlite)
  repo.ts            arquivos, versões, exportar/importar projeto
  queue.ts           fila de conversão IFC → Fragments
  convert-worker.ts  conversão em worker_threads
  ifc-index.ts       índice de propriedades (web-ifc)
  ipc.ts             canais IPC e protocolo planobras://
src/preload/         API segura exposta à interface (window.api)
src/shared/types.ts  tipos compartilhados
src/renderer/src/
  pages/             Projetos, Projeto, Visualizador
  viewer/            motor 3D, régua, Gantt, painéis
  model/             lógica pura com testes (filtros, CPM, 4D, status, configurações)
  store/             estado (zustand)
  styles.css         tokens de cor dos temas
```

### Trocar o logo

1. Substitua `build/icon.png` (1024×1024, de preferência com fundo transparente).
2. Substitua o desenho em `src/renderer/src/components/Logo.tsx`.
3. Rode `npm run dist`.

## Licença

[MIT](LICENSE)
