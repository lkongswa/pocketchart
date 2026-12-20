import React from 'react';
import { explainDenial, parseDenialCodes } from '../../../shared/denialCodes';

/** The codes the insurance sent, as small labels. */
export function CodeBadges({ text }: { text?: string | null }) {
  return <>{parseDenialCodes(text).map((t) => <span key={t.label} className="bv-code">{t.label}</span>)}</>;
}

/** What the codes mean in plain words, how to fix it, and who pays. */
export function CodeMeaning({ text }: { text?: string | null }) {
  const e = explainDenial(text);
  if (!e) return null;
  if (!e.main) return <div className="bv-say"><p>That code isn’t in the list yet. Look for its meaning on the insurance’s letter.</p></div>;
  return (
    <div className="bv-say">
      <p><b>What it means</b><span>{e.main.info!.meaning}</span></p>
      <p><b>How to fix it</b><span>{e.main.info!.fix}</span></p>
      {e.whoPays && <p><b>Who pays</b><span>{e.whoPays}</span></p>}
    </div>
  );
}

/** A claim the clearinghouse sent back before the insurance saw it. */
export const SentBack = ({ reason }: { reason: string }) => (
  <div className="bv-say" data-sent-back><p><b>Sent back</b><span>{reason}</span></p></div>
);
