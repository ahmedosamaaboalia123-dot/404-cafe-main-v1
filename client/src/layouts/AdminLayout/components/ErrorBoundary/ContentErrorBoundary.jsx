import React, { Component } from "react";
import { AlertTriangle, RefreshCw, Home } from "lucide-react";
import "./ContentErrorBoundary.css";

/**
 * ContentErrorBoundary - Non-Crashing Shell Content Isolation Boundary (HSB-S01 & Rule 3)
 * Guarantees that unhandled JavaScript exceptions in child modules/routes do not crash
 * the overall Admin Shell. The Header, Sidebar, LiveClock, UserMenu, and Shift controls
 * remain 100% operational and interactive.
 */
export class ContentErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    this.setState({ errorInfo });
    // Safe console logging for field debugging
    if (typeof console !== "undefined" && console.error) {
      console.error("[ContentErrorBoundary] Caught route failure:", error, errorInfo);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  handleNavigateHome = () => {
    if (typeof window !== "undefined") {
      window.location.href = "/admin";
    }
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <div className="content-error-boundary" role="alert" dir="rtl">
          <div className="content-error-boundary__card">
            <div className="content-error-boundary__icon-wrapper">
              <AlertTriangle className="content-error-boundary__icon" size={36} aria-hidden="true" />
            </div>
            <h2 className="content-error-boundary__title">
              حدث خطأ غير متوقع أثناء تحميل هذا القسم
            </h2>
            <p className="content-error-boundary__description">
              تعذر استكمال معالجة هذه الصفحة، لكن شل الملاحة وإدارة الورديات والحضور لا زالت تعمل بشكل طبيعي. يمكنك إعادة المحاولة أو الانتقال لقسم آخر عبر القائمة الجانبية.
            </p>
            {this.state.error?.message && (
              <div className="content-error-boundary__details">
                <code>{this.state.error.message}</code>
              </div>
            )}
            <div className="content-error-boundary__actions">
              <button
                type="button"
                className="content-error-boundary__btn content-error-boundary__btn--retry"
                onClick={this.handleRetry}
              >
                <RefreshCw size={16} aria-hidden="true" />
                <span>إعادة محاولة تحميل القسم</span>
              </button>
              <button
                type="button"
                className="content-error-boundary__btn content-error-boundary__btn--home"
                onClick={this.handleNavigateHome}
              >
                <Home size={16} aria-hidden="true" />
                <span>العودة للوحة التحكم</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ContentErrorBoundary;
