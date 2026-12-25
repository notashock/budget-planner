import React from 'react';
import { AnimatedModal } from './AnimatedModal.jsx';

/** Cancelling a plan that pays for a goal: what happens to the goal. */
export function CancelGoalSheet({ plan, onClose, onCancelPlan }) {
  return (
    <AnimatedModal isOpen={Boolean(plan)} onClose={onClose} maxWidth="440px" title="Cancel scheduled goal">
      {plan && (
        <div className="form-stack">
          <p className="field-hint">
            This planned transaction is linked to your goal <strong>{plan.name}</strong>. What should happen to the goal?
          </p>
          <div className="sheet-actions">
            <button type="button" className="btn-primary" onClick={() => onCancelPlan('return_to_logged')}>
              Keep the goal, plan it later
            </button>
            <button type="button" className="link-btn danger" onClick={() => onCancelPlan('dropped')}>
              Drop the goal
            </button>
          </div>
        </div>
      )}
    </AnimatedModal>
  );
}
