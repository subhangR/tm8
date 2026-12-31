/** Appearance: glossy or soft clay bots. Drawn on a bot, because that is what it changes. */
import { BotDrawing } from './BotDrawing';
import { BOT_FINISHES, setBotFinish, useBotFinish } from './finish-store';
import './bots.css';

export function BotFinishPicker() {
  const finish = useBotFinish();
  return (
    <div className="bot-finish" role="radiogroup" aria-label="Teammate bots" data-testid="bot-finish">
      <span className="bot-finish__label" aria-hidden>Teammate bots</span>
      {BOT_FINISHES.map((choice) => (
        <button
          key={choice.id}
          type="button"
          role="radio"
          aria-checked={finish === choice.id}
          className="bot-finish__choice"
          title={choice.title}
          onClick={() => setBotFinish(choice.id)}
          data-testid={`bot-finish-${choice.id}`}
        >
          <BotDrawing job="worker" company="claude" tier={2} finish={choice.id} className="bot-finish__bot" />
          {choice.label}
        </button>
      ))}
    </div>
  );
}
