import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { haptics } from '../utils/haptics.js';
import { formatAmount } from './ui/Amount.jsx';
import { Button } from './ui/Button.jsx';
import { useConfirm } from './ui/ConfirmDialog.jsx';
import { ListGroup, ListRow } from './ui/ListRow.jsx';
import { Section } from './ui/Section.jsx';
import { Sheet } from './ui/Sheet.jsx';
import { Switch } from './ui/Switch.jsx';
import { Fold } from './motion/Fold.jsx';

const initial = (name) => ([...(name || '')][0] || '').toUpperCase();

function ProfileForm({ profile, busy, onSave, onDelete, onCancel }) {
  const [name, setName] = useState(profile?.name || '');
  const [handle, setHandle] = useState(profile?.handle || '');
  const submit = (e) => {
    e.preventDefault();
    onSave({ name, handle });
  };
  return (
    <form className="form-stack" autoComplete="off" onSubmit={submit}>
      <div className="sheet-group">
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="profile-name">Name</label>
          <input id="profile-name" className="sheet-row-input" type="text" required maxLength={50} placeholder="Required"
            value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="sheet-row">
          <label className="sheet-row-label" htmlFor="profile-handle">Username</label>
          <input id="profile-handle" className="sheet-row-input" type="text" required maxLength={21} placeholder="@username"
            autoCapitalize="none" autoCorrect="off" spellCheck={false}
            value={handle} onChange={(e) => setHandle(e.target.value)} />
        </div>
      </div>
      <div className="sheet-actions">
        <Button variant="primary" type="submit" disabled={busy || !name.trim() || !handle.trim()}>
          {profile ? 'Save changes' : 'Create profile'}
        </Button>
        {profile && <Button onClick={onCancel} disabled={busy}>Back</Button>}
        {profile && <Button variant="danger" onClick={onDelete} disabled={busy}>Delete profile</Button>}
      </div>
    </form>
  );
}

/** What the person recorded as being between you: up to two amounts, "Settled", or nothing yet. */
function Owed({ money, symbol }) {
  if (!money) return null;
  const amount = (value) => formatAmount(value, { mode: value % 100 ? 'detail' : 'summary', symbol });
  if (!money.owedToYou && !money.owedByYou) return <span className="profile-settled">Settled</span>;
  return (
    <span className="profile-owed">
      {money.owedToYou > 0 && <span>Owes you <b className="tabular-nums">{amount(money.owedToYou)}</b></span>}
      {money.owedByYou > 0 && <span>You owe <b className="tabular-nums">{amount(money.owedByYou)}</b></span>}
    </span>
  );
}

/** A person who opens in place to show what can be done with them. */
function Person({ person, caption, value = null, open, onToggle, children }) {
  return (
    <div role="listitem" className="profile-person">
      <ListRow leading={initial(person.name)} title={person.name} caption={caption} value={value}
        onClick={onToggle}
        trailing={<span className={`acct-row-chev${open ? ' open' : ''}`} aria-hidden="true">›</span>} />
      <Fold open={open} reveal><div className="profile-person-body">{children}</div></Fold>
    </div>
  );
}

/**
 * The user's profile, who they follow and who follows them (ADR 0094). Following someone
 * shows only the money between the two of you, from the Held & Lent records they switched on for you.
 */
function ProfileBody({ currencySymbol }) {
  const confirm = useConfirm();
  const [data, setData] = useState(null);
  const [funds, setFunds] = useState([]);
  const [editing, setEditing] = useState(false);
  const [handle, setHandle] = useState('');
  const [openId, setOpenId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      const [page, people] = await Promise.all([api.getProfile(), api.getPersonFunds()]);
      setData(page);
      setFunds(people?.funds || []);
    } catch (err) {
      setError(err?.message || 'Could not load your profile.');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Every change answers with the whole page. True when it went through.
  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      setData(await action());
      haptics.confirm();
      return true;
    } catch (err) {
      haptics.reject();
      setError(err?.message || 'Could not save. Please try again.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const problem = error && <div className="form-error" role="alert">{error}</div>;
  if (!data) {
    return error
      ? <div className="form-stack">{problem}<Button onClick={load}>Try again</Button></div>
      : <p className="field-hint" role="status">Loading…</p>;
  }

  const { profile, following, followers } = data;
  if (!profile || editing) {
    const remove = async () => {
      if (!(await confirm({
        title: 'Delete your profile?',
        message: 'You stop following everyone, and everyone stops following you.',
        confirmLabel: 'Delete',
        danger: true
      }))) return;
      if (await run(api.deleteProfile)) setEditing(false);
    };
    return (
      <>
        {problem}
        <ProfileForm profile={profile} busy={busy} onDelete={remove} onCancel={() => { setError(''); setEditing(false); }}
          onSave={async (values) => { if (await run(() => api.saveProfile(values))) setEditing(false); }} />
      </>
    );
  }

  const requests = followers.filter((f) => f.status === 'pending');
  const accepted = followers.filter((f) => f.status === 'accepted');
  const iFollow = new Set(following.map((f) => f.handle));
  const toggle = (id) => setOpenId((now) => (now === id ? null : id));
  const end = (id) => run(() => api.endFollow(id));
  // Starting again needs a new request, so an accepted one asks first
  const endAccepted = async (f, title, confirmLabel) => {
    if (await confirm({ title, message: 'A new request is needed to follow again.', confirmLabel, danger: true })) await end(f.id);
  };

  const follow = async (e) => {
    e.preventDefault();
    if (await run(() => api.follow(handle))) setHandle('');
  };
  const accept = async (id) => {
    if (await run(() => api.acceptFollow(id))) setOpenId(id);
  };
  const setRecord = (f, fundId, on) => run(() => api.setFollowRecords(
    f.id, on ? [...f.personFundIds, fundId] : f.personFundIds.filter((id) => id !== fundId)
  ));
  // Marked for someone else already: theirs, so not offered here
  const recordsFor = (f) => funds.filter((fund) => f.personFundIds.includes(fund.id)
    || (fund.status !== 'settled' && !followers.some((o) => o.personFundIds.includes(fund.id))));

  return (
    <div className="profile-page">
      <ListGroup>
        <ListRow role="listitem" className="profile-me" leading={initial(profile.name)} title={profile.name} caption={`@${profile.handle}`}
          trailing={<Button size="sm" onClick={() => setEditing(true)}>Edit</Button>} />
      </ListGroup>

      <form className="profile-follow" autoComplete="off" onSubmit={follow}>
        <input className="input-field" type="text" aria-label="Username to follow" placeholder="@username" maxLength={21}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} value={handle} onChange={(e) => setHandle(e.target.value)} />
        <Button variant="primary" type="submit" disabled={busy || !handle.trim()}>Follow</Button>
      </form>
      {problem}

      {requests.length > 0 && (
        <Section title="Requests">
          <ListGroup>
            {requests.map((f) => (
              <ListRow key={f.id} role="listitem" leading={initial(f.name)} title={f.name} caption={`@${f.handle}`}
                trailing={(
                  <>
                    <Button size="sm" disabled={busy} aria-label={`Decline ${f.name}`} onClick={() => end(f.id)}>Decline</Button>
                    <Button size="sm" variant="primary" disabled={busy} aria-label={`Accept ${f.name}`} onClick={() => accept(f.id)}>Accept</Button>
                  </>
                )} />
            ))}
          </ListGroup>
        </Section>
      )}

      {following.length > 0 && (
        <Section title="Following">
          <ListGroup>
            {following.map((f) => {
              const pending = f.status === 'pending';
              return (
                <Person key={f.id} person={f} caption={`${pending ? 'Requested · ' : ''}@${f.handle}`}
                  value={f.money ? <Owed money={f.money} symbol={currencySymbol} /> : null}
                  open={openId === f.id} onToggle={() => toggle(f.id)}>
                  <Button size="sm" disabled={busy} onClick={() => (pending ? end(f.id) : endAccepted(f, `Unfollow ${f.name}?`, 'Unfollow'))}>{pending ? 'Cancel request' : 'Unfollow'}</Button>
                </Person>
              );
            })}
          </ListGroup>
        </Section>
      )}

      {accepted.length > 0 && (
        <Section title="Followers">
          <ListGroup>
            {accepted.map((f) => {
              const records = recordsFor(f);
              return (
                <Person key={f.id} person={f} caption={`@${f.handle}`} open={openId === f.id} onToggle={() => toggle(f.id)}>
                  {records.length > 0 && (
                    <div className="profile-records" role="group" aria-label={`Shown to ${f.name}`}>
                      <span className="ui-section-title">{`Shown to ${f.name}`}</span>
                      {records.map((fund) => {
                        const what = `${fund.personName}, ${fund.direction === 'held' ? 'you owe' : 'owes you'} ${formatAmount(Math.max(0, fund.outstanding), { mode: fund.outstanding % 100 ? 'detail' : 'summary', symbol: currencySymbol })}`;
                        return (
                          <div key={fund.id} className="profile-record">
                            <span>{what}</span>
                            <Switch label={what} checked={f.personFundIds.includes(fund.id)} disabled={busy}
                              onChange={(on) => setRecord(f, fund.id, on)} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="profile-person-actions">
                    {!iFollow.has(f.handle) && (
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => run(() => api.follow(f.handle))}>Follow back</Button>
                    )}
                    <Button size="sm" disabled={busy} onClick={() => endAccepted(f, `Remove ${f.name}?`, 'Remove')}>Remove</Button>
                  </div>
                </Person>
              );
            })}
          </ListGroup>
        </Section>
      )}
    </div>
  );
}

export function ProfileSheet({ isOpen, onClose, currencySymbol = '₹' }) {
  return (
    <Sheet isOpen={isOpen} onClose={onClose} title="Profile" cancelLabel="Close" maxWidth="480px">
      <ProfileBody currencySymbol={currencySymbol} />
    </Sheet>
  );
}
