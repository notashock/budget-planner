import React, { useState } from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { Amount, formatAmount } from '../components/ui/Amount.jsx';
import { IconButton } from '../components/ui/IconButton.jsx';
import { ListRow, ListGroup } from '../components/ui/ListRow.jsx';
import { Section } from '../components/ui/Section.jsx';
import { Sheet } from '../components/ui/Sheet.jsx';
import { ConfirmProvider, useConfirm } from '../components/ui/ConfirmDialog.jsx';

describe('Amount', () => {
  it('shows whole rupees in summary mode and paise in detail mode', () => {
    expect(formatAmount(5420050)).toBe('₹54,201');
    expect(formatAmount(5420050, { mode: 'detail' })).toBe('₹54,200.50');
    expect(formatAmount(-12000, { mode: 'detail' })).toBe('-₹120.00');
    expect(formatAmount(8500000, { signed: true })).toBe('+₹85,000');
  });

  it('colours money in only when asked', () => {
    const { rerender } = render(<Amount value={100} tone="auto" />);
    expect(screen.getByText('₹1')).toHaveClass('ui-amount-in');
    rerender(<Amount value={100} />);
    expect(screen.getByText('₹1')).not.toHaveClass('ui-amount-in');
  });
});

describe('IconButton', () => {
  it('has an accessible name and the tinted tone', () => {
    render(<IconButton label="New goal" tone="tinted"><svg /></IconButton>);
    const btn = screen.getByRole('button', { name: 'New goal' });
    expect(btn).toHaveClass('ui-icon-btn', 'ui-icon-btn-tinted');
  });
});

describe('ListRow and Section', () => {
  it('renders title, caption, value and a clickable main area', () => {
    const onClick = vi.fn();
    render(
      <Section title="Bank accounts">
        <ListGroup>
          <ListRow title="HDFC Salary" caption="Primary" value={<Amount value={100000} />} onClick={onClick} />
        </ListGroup>
      </Section>
    );
    expect(screen.getByRole('region', { name: 'Bank accounts' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /HDFC Salary/ }));
    expect(onClick).toHaveBeenCalled();
    expect(screen.getByText('₹1,000')).toBeInTheDocument();
  });
});

describe('Sheet', () => {
  function Harness({ onAction }) {
    const [open, setOpen] = useState(true);
    return (
      <Sheet isOpen={open} onClose={() => setOpen(false)} title="New spend" actionLabel="Add" onAction={onAction} dataTestId="sheet">
        <p>Body</p>
      </Sheet>
    );
  }

  it('shows the top bar and closes on Escape and Cancel', async () => {
    const onAction = vi.fn();
    render(<Harness onAction={onAction} />);
    expect(screen.getByRole('dialog', { name: 'New spend' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAction).toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('closes from Cancel', async () => {
    render(<Harness onAction={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('ConfirmDialog', () => {
  function Asker({ onAnswer }) {
    const confirm = useConfirm();
    return <button type="button" onClick={async () => onAnswer(await confirm({ title: 'Delete this transaction?', confirmLabel: 'Delete', danger: true }))}>Ask</button>;
  }

  it('resolves true on confirm and false on cancel', async () => {
    const answers = [];
    render(<ConfirmProvider><Asker onAnswer={(a) => answers.push(a)} /></ConfirmProvider>);

    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Delete this transaction?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(answers).toEqual([true]));

    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await screen.findByText('Delete this transaction?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(answers).toEqual([true, false]));
  });
});
