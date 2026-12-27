/**
 * "Paracaídas": si una pantalla falla por un error inesperado, en vez de quedarse en blanco
 * se muestra un aviso con un botón para recargar. Los datos guardados no se pierden.
 */
import { Component, type ReactNode } from "react";
import { t } from "../lib/i18n";
import Icon from "./Icon";

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<{ children: ReactNode; screen: string }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  // Al ir a otra pantalla se vuelve a intentar: el fallo de una no debe tapar las demás
  componentDidUpdate(prev: { screen: string }) {
    if (this.state.error && prev.screen !== this.props.screen) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card space-y-3 bg-red-50 text-red-900 ring-red-200">
        <p className="flex items-center gap-2 font-bold"><Icon name="alert" /> {t("Algo ha fallado en esta pantalla.")}</p>
        <p className="text-sm">{t("Lo que ya estaba guardado no se ha perdido.")}</p>
        <p className="break-words font-mono text-xs text-red-700">{this.state.error.message}</p>
        <button type="button" className="btn-primary w-full" onClick={() => window.location.reload()}>
          <Icon name="refresh" /> {t("Recargar la app")}
        </button>
      </div>
    );
  }
}
