import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles/tokens.css'

const container = document.getElementById('root')
if (!container) throw new Error('root element missing')

ReactDOM.createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

window.addEventListener('error', (e) => {
  window.api.log.error('renderer error', { message: e.message, filename: e.filename })
})
window.addEventListener('unhandledrejection', (e) => {
  window.api.log.error('renderer unhandledrejection', { reason: String(e.reason) })
})
