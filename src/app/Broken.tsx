import { Component, type ReactNode } from 'react';
import { downloadStudy } from './parts.tsx';
import { kept } from './useStudy.ts';
import { Icon } from './icons.tsx';

/** Shows an error in the tool itself, with the study still there to save. */
export class Broken extends Component<{ children: ReactNode }, { message: string | null }> {
  override state = { message: null as string | null };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  /** Goes back to the study before the change that led here. */
  undo = () => {
    kept.study = kept.past.at(-1) ?? kept.study;
    kept.past = kept.past.slice(0, -1);
    this.setState({ message: null });
  };

  override render() {
    if (this.state.message === null) return this.props.children;
    return (
      <main className="content" role="alert">
        <h1>This screen stopped working</h1>
        <span>The study is still open. Save it before you go on.</span>
        <div className="row">
          <button type="button" className="primary" onClick={() => kept.study && downloadStudy(kept.study)}><Icon name="save" />Save study</button>
          {kept.past.length > 0 && <button type="button" onClick={this.undo}><Icon name="undo-2" />Undo last change</button>}
          <button type="button" onClick={() => this.setState({ message: null })}>Back to the study</button>
        </div>
        <span className="muted">Error: {this.state.message}</span>
      </main>
    );
  }
}
