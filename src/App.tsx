import React from 'react';
import { CaldasWorld } from './components/CaldasWorld';

interface AppErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  AppErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown): AppErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error);
    return { hasError: true, message };
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="w-screen h-screen bg-[#0b0f14] text-[#f4f1ea] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-sm border border-amber-400/35 bg-[#0f1621] p-6 shadow-2xl text-center">
            <h1 className="font-display text-2xl font-extrabold uppercase tracking-wide text-amber-300">
              Error al iniciar el juego
            </h1>
            <p className="mt-2 text-sm text-[#f4f1ea]/80">
              Ocurrió un problema inesperado al cargar la escena 3D.
            </p>
            {this.state.message && (
              <p className="mt-2 text-xs font-mono-num text-rose-300/90 break-words">
                {this.state.message}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 px-4 py-2 rounded-sm bg-amber-500 hover:bg-amber-400 text-[#080c12] text-xs font-extrabold uppercase tracking-wider cursor-pointer"
            >
              Recargar juego
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  return (
    <AppErrorBoundary>
      <CaldasWorld />
    </AppErrorBoundary>
  );
}
