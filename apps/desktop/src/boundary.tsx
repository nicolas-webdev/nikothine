import { t } from "./i18n";
import { Component, type ReactNode } from "react";
import { Button, EmptyState, Title } from "./ui";

/** Keeps one broken screen from taking the whole window down. */
export class ScreenBoundary extends Component<{ title: string; children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <>
        <Title>{this.props.title}</Title>
        <EmptyState
          art="error"
          title={t("This screen hit a problem")}
          actions={
            <Button main icon="reload" onClick={() => this.setState({ error: null })}>
              {t("Try again")}
            </Button>
          }
        >
          {t("Your agent files were not changed. If this keeps happening, include these details when you report the issue.")}
          <code className="mt-2 block rounded-[6px] bg-field px-2 py-1.5 font-mono text-[11px] text-soft [overflow-wrap:anywhere]">
            {this.state.error.message}
          </code>
        </EmptyState>
      </>
    );
  }
}
