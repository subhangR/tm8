/**
 * THE BOT ON A TEAMMATE'S PAGE: in 3D, with what it stands for in words, and the
 * picker for another one.
 *
 * The words are not decoration. Colour, eyes and rings are a code, and this is the
 * one surface with the room to say what they mean.
 */
import { useCallback, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMenuAnchor } from '../kit/useMenuAnchor';
import { useDismissable } from '../panels/useDismissable';
import { BotDrawing } from './BotDrawing';
import { BotStage } from './BotStage';
import { FAMILIES, JOBS, jobOf } from './characters';
import { botAvatar, COMPANY, jobForName, modelLook, modelWords, pickedJob } from './resolve';
import './bots.css';

const PICKER_WIDTH = 344;
const PICKER_HEIGHT = 420;

export interface BotBlockProps {
  name: string;
  model: string | null;
  avatar: string | null;
  /** Save the pick. Absent: this host cannot write, and no picker is offered. */
  onPick?: ((avatar: string) => Promise<void>) | undefined;
}

export function BotBlock({ name, model, avatar, onPick }: BotBlockProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trigger = useRef<HTMLSpanElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismissable(open, [trigger, menu], close);
  const anchor = useMenuAnchor(open, trigger, menu, close, PICKER_HEIGHT, PICKER_WIDTH, true);

  const picked = pickedJob(avatar);
  const jobId = picked ?? jobForName(name);
  const job = jobOf(jobId)!;
  const { company, tier } = modelLook(model);
  const runs = modelWords(model);

  const choose = async (id: string | null) => {
    if (!onPick || busy) return;
    setBusy(true);
    setError('');
    try {
      await onPick(botAvatar(id));
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bot-block" data-testid="bot-block">
      <BotStage look={{ job: jobId, company, tier, effort: 0 }} label={`${name}: ${job.name} bot, running on ${runs ?? 'the default model'}`} />
      <div className="bot-block__text">
        <span className="bot-block__job">{job.name}</span>
        <span className="bot-block__does">{job.does}</span>
        <span className="bot-block__runs">
          {runs ? `${runs}: ${COMPANY[company].name} colours, ${tier} neck ${tier === 1 ? 'ring' : 'rings'}` : 'No model of its own yet'}
        </span>
        {onPick ? (
          <span ref={trigger}>
            <button type="button" className="pn-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setError(''); setOpen((v) => !v); }}>
              Change bot
            </button>
          </span>
        ) : null}
      </div>
      {open && anchor ? createPortal(
        <div ref={menu} style={anchor.style} className="bot-picker" role="dialog" aria-label={`Pick a bot for ${name}`}>
          <button type="button" className="bot-picker__auto" aria-pressed={picked === null} disabled={busy} onClick={() => void choose(null)}>
            Go by the name
          </button>
          {error ? <p role="alert" className="bot-picker__error">Not saved: {error}</p> : null}
          {FAMILIES.map((family) => (
            <section key={family.id} aria-label={family.name}>
              <h4 className="bot-picker__family">{family.name}</h4>
              <div className="bot-picker__grid">
                {JOBS.filter((each) => each.fam === family.id).map((each) => (
                  <button key={each.id} type="button" className="bot-picker__bot" aria-pressed={picked === each.id} disabled={busy} title={each.does} onClick={() => void choose(each.id)}>
                    <BotDrawing job={each.id} company={company} detail="small" />
                    <span>{each.name}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>,
        anchor.host,
      ) : null}
    </div>
  );
}
