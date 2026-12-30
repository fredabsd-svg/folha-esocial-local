import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ProvedorApp } from './contexto';
import './estilos.css';
import './folha.css';

// Aplica tema e densidade sincronamente antes da primeira renderização (zero FOUC, 100% CSP script-src 'self').
(function aplicarPreferenciasIniciais() {
  try {
    const temaSalvo = localStorage.getItem('folha.tema');
    const tema =
      temaSalvo === 'claro' || temaSalvo === 'escuro'
        ? temaSalvo
        : window.matchMedia?.('(prefers-color-scheme: dark)').matches
          ? 'escuro'
          : 'claro';
    document.documentElement.dataset.tema = tema;

    const densSalva = localStorage.getItem('folha.densidade');
    document.documentElement.dataset.densidade = densSalva === 'compacto' ? 'compacto' : 'padrao';
  } catch {
    document.documentElement.dataset.tema = 'claro';
    document.documentElement.dataset.densidade = 'padrao';
  }
})();

createRoot(document.getElementById('raiz')!).render(
  <StrictMode>
    <ProvedorApp>
      <App />
    </ProvedorApp>
  </StrictMode>,
);
