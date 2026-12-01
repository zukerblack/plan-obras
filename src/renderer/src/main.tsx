import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import './styles.css'
import { initTheme } from './store/theme'
import { useProjects } from './store/projects'
import { useSettings } from './store/settings'
import { ProjectsPage } from './pages/ProjectsPage'
import { ProjectPage } from './pages/ProjectPage'
import { ViewerPage } from './pages/ViewerPage'
import { GlobalDialogs } from './components/GlobalDialogs'
import { useViewer, gidsToMap, mapToGids } from './viewer/store'
import { useWork } from './store/work'
import { useScheduleUi } from './store/scheduleUi'
import { useTheme } from './store/theme'

initTheme()

// Acesso de depuração/testes automatizados (tests/e2e).
;(window as unknown as { __po: unknown }).__po = { useProjects, useSettings, useViewer, useWork, useTheme, gidsToMap, mapToGids, useScheduleUi }

const root = createRoot(document.getElementById('root')!)

async function start() {
  try {
    await Promise.all([useSettings.getState().load(), useProjects.getState().init()])
  } catch (e) {
    root.render(
      <div style={{ padding: 32, fontFamily: 'Segoe UI' }}>
        <h2>Não foi possível abrir os dados do Plan Obras</h2>
        <pre style={{ whiteSpace: 'pre-wrap' }}>{e instanceof Error ? e.message : String(e)}</pre>
      </div>
    )
    return
  }
  root.render(
    <StrictMode>
      <HashRouter>
        <Routes>
          <Route path="/" element={<ProjectsPage />} />
          <Route path="/projetos/:id" element={<ProjectPage />} />
          <Route path="/projetos/:id/visualizador" element={<ViewerPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <GlobalDialogs />
      </HashRouter>
    </StrictMode>
  )
}

void start()
