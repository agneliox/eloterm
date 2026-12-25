// Entry of the web client (RFC 0009 part B); the client itself is in WebApp.tsx.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../App.css'
import './web.css'
import { WebApp } from './WebApp'

const root = document.getElementById('root')!
root.className = 'web dark'
createRoot(root).render(<StrictMode><WebApp /></StrictMode>)
