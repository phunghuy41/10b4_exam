import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Đã xảy ra lỗi hiển thị không mong muốn.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[10B4 Exam] Caught UI error:', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100svh] study-backdrop flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-[28px] liquid-glass border border-white/85 dark:border-white/10 p-6 sm:p-8 text-center space-y-5">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <AlertTriangle className="w-6 h-6" aria-hidden="true" />
          </div>

          <div className="space-y-2">
            <h1 className="display-font text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              Có sự cố hiển thị tạm thời
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Dữ liệu câu hỏi và tiến trình làm bài của bạn vẫn được lưu an toàn. Hãy thử tải lại
              giao diện bên dưới.
            </p>
            {this.state.errorMessage && (
              <p className="text-xs font-mono text-rose-700 dark:text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-xl p-2.5 break-words">
                {this.state.errorMessage}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="min-h-[44px] px-5 py-2.5 rounded-2xl border border-slate-200 dark:border-white/15 bg-white/80 dark:bg-white/[0.06] text-slate-800 dark:text-white text-sm font-semibold inline-flex items-center gap-2 hover:bg-white dark:hover:bg-white/10 transition-colors"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
              <span>Thử tải lại</span>
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="min-h-[44px] px-5 py-2.5 rounded-2xl liquid-btn-primary text-white text-sm font-semibold inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
              <span>Tải lại trang</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
