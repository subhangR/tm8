import { useEffect, useId, useState } from 'react';
import {
  IdentityProfileContactsSchema,
  type IdentityProfileContacts,
  type IdentityProfileUpdateInput,
  type IdentityProfileView,
} from '@tm8/contract';
import type { IdentityView } from '../data/seam';
import { Avatar } from '../kit';
import { VectorIcon } from '../kit/VectorIcon';
import { SectionAbsent, SectionFrame } from './SectionFrame';
import { SETTINGS_SECTIONS } from './types';
import './identity-profile.css';

// The legacy top-level email can be visible to peers. This editor may only
// submit email in the private contacts patch.
export type ProfileDraftInput = Omit<IdentityProfileUpdateInput, 'clientMutationId' | 'email'>;

const HEADING = SETTINGS_SECTIONS.find((s) => s.id === 'account')!.heading;

export interface IdentityProfileSectionProps {
  identity: IdentityView | null;
  spaceId: string;
  onSave: (input: ProfileDraftInput) => Promise<IdentityProfileView>;
  onSaved?: (view: IdentityProfileView) => void;
}

export function globalIdProblem(value: string): string | null {
  if (value.length < 3 || value.length > 200) return 'globalId must be 3–200 characters.';
  if (!/^[^:\s]+:\S+$/.test(value)) return 'Use issuer:subject for globalId, with no spaces.';
  return null;
}

export const GLOBAL_ID_EXPLAINER =
  'Your global id helps other servers match your name and avatar. It’s not a login and is never used to decide permissions.';

export function refusalField(detail: string): 'globalId' | 'whole' {
  return /global[\s_-]?id/i.test(detail) ? 'globalId' : 'whole';
}

const DISPLAY_FIELDS = ['displayName', 'avatar', 'globalId'] as const;
const CONTACT_FIELDS = ['email', 'phone', 'linkedin', 'github'] as const;
type Field = typeof DISPLAY_FIELDS[number] | keyof IdentityProfileContacts;
type Draft = Record<Field, string>;
type Problem = { where: Field | 'whole'; text: string; refused?: boolean };

interface FieldSpec {
  label: string;
  placeholder: string;
  type: 'text' | 'url' | 'email' | 'tel';
  autoComplete: string;
  maxLength: number;
  testId?: string;
}

const FIELDS: Record<Field, FieldSpec> = {
  displayName: {
    label: 'Display name', placeholder: 'not set', type: 'text', autoComplete: 'nickname',
    maxLength: 200, testId: 'profile-display-name',
  },
  avatar: {
    label: 'Avatar URL', placeholder: 'https://example.com/photo.jpg', type: 'url',
    autoComplete: 'photo', maxLength: 2000,
  },
  email: {
    label: 'Email', placeholder: 'you@example.com', type: 'email', autoComplete: 'email', maxLength: 320,
  },
  phone: {
    label: 'Phone', placeholder: '+1 202 555 0140', type: 'tel', autoComplete: 'tel', maxLength: 40,
  },
  linkedin: {
    label: 'LinkedIn', placeholder: 'https://linkedin.com/in/your-name', type: 'url',
    autoComplete: 'off', maxLength: 512,
  },
  github: {
    label: 'GitHub', placeholder: 'https://github.com/your-name', type: 'url',
    autoComplete: 'off', maxLength: 100,
  },
  globalId: {
    label: 'Global id', placeholder: 'not set — e.g. google:12345', type: 'text',
    autoComplete: 'off', maxLength: 200, testId: 'profile-global-id',
  },
};

function draftOf(identity: IdentityView): Draft {
  return {
    displayName: identity.displayName ?? '',
    avatar: identity.avatar ?? '',
    globalId: identity.globalId ?? '',
    email: identity.contacts?.email ?? '',
    phone: identity.contacts?.phone ?? '',
    linkedin: identity.contacts?.linkedin ?? '',
    github: identity.contacts?.github ?? '',
  };
}

function changes(draft: Draft, baseline: Draft): ProfileDraftInput {
  const patch: ProfileDraftInput = {};
  // The original display writer only accepts nonempty strings. Private
  // contacts support an explicit clear, distinct from an omitted field.
  for (const key of DISPLAY_FIELDS) {
    const value = draft[key].trim();
    if (value && value !== baseline[key]) patch[key] = value;
  }
  const contacts: IdentityProfileContacts = {};
  for (const key of CONTACT_FIELDS) {
    // Share URLs often include tracking parameters. Keep just the profile.
    const raw = draft[key].trim();
    const value = key === 'linkedin' || key === 'github' ? raw.split(/[?#]/, 1)[0] || raw : raw;
    if (value !== baseline[key]) contacts[key] = value || null;
  }
  if (Object.keys(contacts).length) patch.contacts = contacts;
  return patch;
}

function validAvatar(value: string) {
  if (/^data:image\/(?:png|jpeg|webp|gif|svg\+xml)[;,]/i.test(value)) return true;
  try {
    const url = new URL(value);
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function validate(input: ProfileDraftInput): Problem | null {
  if (input.avatar && !validAvatar(input.avatar)) {
    return { where: 'avatar', text: 'Enter an image URL starting with https:// or http://.' };
  }
  if (input.contacts) {
    const parsed = IdentityProfileContactsSchema.safeParse(input.contacts);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { where: issue.path[0] as keyof IdentityProfileContacts, text: issue.message };
    }
  }
  if (input.globalId) {
    const text = globalIdProblem(input.globalId);
    if (text) return { where: 'globalId', text };
  }
  return null;
}

export function IdentityProfileSection({ identity, ...props }: IdentityProfileSectionProps) {
  return (
    <SectionFrame title={HEADING} bodyTestId="account-body">
      {identity ? (
        // Switching accounts must throw away the whole private draft, even
        // when both viewers happen to have the same display name.
        <ProfileEditor key={identity.identityId} identity={identity} {...props} />
      ) : (
        <SectionAbsent
          testId="profile-absent"
          head="Your identity could not be read."
          why="Reopen settings to try loading your profile again."
        />
      )}
    </SectionFrame>
  );
}

function ProfileEditor({
  identity, spaceId, onSave, onSaved,
}: IdentityProfileSectionProps & { identity: IdentityView }) {
  const uid = useId();
  const [baseline, setBaseline] = useState(() => draftOf(identity));
  const [edits, setEdits] = useState<Partial<Draft>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [phase, setPhase] = useState<'idle' | 'saving' | 'saved'>('idle');

  // A refresh may supply new values for untouched fields. An edit, including
  // an explicit empty string, takes precedence until saved or discarded.
  useEffect(() => setBaseline(draftOf(identity)), [identity]);
  useEffect(() => {
    if (!problem || problem.where === 'whole') return;
    const input = document.getElementById(uid + '-' + problem.where);
    const advanced = input?.closest('details');
    if (advanced) advanced.open = true;
    input?.focus();
  }, [problem, uid]);

  const draft = { ...baseline, ...edits };
  const input = changes(draft, baseline);
  const dirty = Object.keys(input).length > 0;
  const saving = phase === 'saving';
  const actorId = identity.memberships.find((m) => m.spaceId === spaceId)?.memberId ?? identity.identityId;
  const previewName = draft.displayName.trim() || baseline.displayName || identity.username;
  const previewUrl = draft.avatar.trim() || baseline.avatar;
  const problemId = problem?.refused ? 'profile-refused' : 'profile-problem';

  function edit(next: Partial<Draft>) {
    setEdits(next);
    setProblem(null);
    setPhase('idle');
  }

  async function submit() {
    if (saving) return;
    const invalid = validate(input);
    if (invalid || !dirty) {
      setProblem(invalid ?? { where: 'whole', text: 'No changes to save.' });
      return;
    }
    setProblem(null);
    setPhase('saving');
    try {
      const written = await onSave(input);
      // Don't rely on a second network request to make the form clean.
      // The response contains only the shared profile, never contacts.
      setBaseline((current) => {
        const next = { ...current };
        for (const key of DISPLAY_FIELDS) {
          if (input[key] !== undefined) next[key] = written[key] ?? input[key];
        }
        for (const key of CONTACT_FIELDS) {
          if (input.contacts?.[key] !== undefined) next[key] = input.contacts[key] ?? '';
        }
        return next;
      });
      setEdits({});
      setPhase('saved');
      onSaved?.(written);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      const where = refusalField(detail);
      setPhase('idle');
      setProblem({
        where,
        refused: true,
        text: where === 'globalId' ? detail : 'Couldn’t save your profile. Your edits are still here. Try again.',
      });
    }
  }

  function field(key: Field) {
    const spec = FIELDS[key];
    const id = uid + '-' + key;
    const error = problem?.where === key ? problem.text : null;
    return (
      <label key={key} className="set-account__field" htmlFor={id}>
        <span className="set-account__label">{spec.label}</span>
        <input
          id={id}
          className="set-account__input"
          data-testid={spec.testId ?? 'profile-' + key}
          type={spec.type}
          autoComplete={spec.autoComplete}
          autoCapitalize={key === 'displayName' ? 'words' : 'none'}
          spellCheck={false}
          aria-label={spec.label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? id + '-error' : undefined}
          maxLength={spec.maxLength}
          placeholder={spec.placeholder}
          value={draft[key]}
          disabled={saving}
          onChange={(e) => edit({ ...edits, [key]: e.target.value })}
        />
        {error && (
          <span className="set-account__field-problem" role="alert" data-testid={problemId} id={id + '-error'}>
            {error}
          </span>
        )}
      </label>
    );
  }

  const formError = problem?.where === 'whole';
  const status = formError ? problem.text
    : saving ? 'Saving…'
    : phase === 'saved' ? 'Profile saved.'
    : dirty ? 'Unsaved changes.'
    : '';

  return (
    <form
      className="set-account"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="set-account__group" role="group" aria-label="How you appear">
        <div className="set-account__identity" data-testid="profile-preview">
          <Avatar actorId={actorId} provenance="human" label={previewName} size={48}
            src={previewUrl && validAvatar(previewUrl) ? previewUrl : null} />
          <div className="set-account__identity-text">
            <h3 className="set-account__identity-name">{previewName}</h3>
            <span className="set-account__identity-sub">@{identity.username}</span>
          </div>
        </div>
        <div className="set-account__grid">
          {field('displayName')}
          {field('avatar')}
        </div>
        <p className="set-account__group-note">
          Your name and avatar appear across your spaces. Leave either blank to keep its current value.
        </p>
      </div>

      <div className="set-account__group" role="group" aria-labelledby={uid + '-contacts'}>
        <div className="set-account__group-head">
          <h3 className="set-account__group-title" id={uid + '-contacts'}>Contact details</h3>
          <span className="set-account__privacy">
            <VectorIcon size={14} paths={['M3 7h10v7H3z', 'M5 7V5a3 3 0 0 1 6 0v2', 'M8 10v1']} />
            Private
          </span>
        </div>
        {identity.contacts ? (
          <>
            <p className="set-account__group-note">
              Clear a field to remove it. Your sign-in email stays the same.
            </p>
            <div className="set-account__grid">
              {CONTACT_FIELDS.map(field)}
            </div>
          </>
        ) : (
          <p className="set-account__group-note">Private contact details are unavailable on this server.</p>
        )}
      </div>

      <details className="set-account__advanced">
        <summary>Advanced identity</summary>
        <div className="set-account__group" role="group" aria-labelledby={uid + '-elsewhere'}>
          <h3 className="set-account__group-title" id={uid + '-elsewhere'}>How other servers recognise you</h3>
          <p className="set-account__group-note">{GLOBAL_ID_EXPLAINER}</p>
          {field('globalId')}
        </div>
      </details>

      <div className="set-account__actions">
        <span
          className="set-account__status"
          data-testid={formError ? problemId : phase === 'saved' ? 'profile-saved' : undefined}
          data-tone={formError ? 'problem' : phase}
          role={formError ? 'alert' : 'status'}
        >
          {status}
        </span>
        <button
          type="button"
          className="set-account__discard"
          disabled={saving || !Object.keys(edits).length}
          onClick={() => edit({})}
        >
          Discard
        </button>
        <button type="submit" className="set-chip" data-testid="profile-save" disabled={saving}>
          Save profile
        </button>
      </div>
    </form>
  );
}
