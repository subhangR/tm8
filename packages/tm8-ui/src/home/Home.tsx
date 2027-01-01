/**
 * HOME: what needs you, what you want done, and who is on what. One page for the
 * phone and the desktop. The shells differ in what stands around it and in where
 * a press leads (`port.ts`), and the page in the order it stands in: on a phone
 * the box is at the bottom, under the thumb. On a computer everybody who works is
 * there to see (`live/`), with the question and the box over them.
 */
import { useState, type ReactNode } from 'react';
import { NeedsYou } from './Ask';
import { Box } from './Box';
import type { Begun, HomePort } from './port';
import { PocketOffice, Stage } from './live/Stage';
import { Work, type Starting } from './Work';
import './home.css';

export interface HomeProps {
  shape: 'desk' | 'phone';
  port: HomePort;
  /** The box of a new chat. It is the one that is there first, and the other is a press away. */
  chat?: ReactNode;
  /** What the shell has to say first: tabs that can come back, a filter that hides all of them. */
  before?: ReactNode;
}

export function Home({ shape, port, chat, before }: HomeProps) {
  const [starting, setStarting] = useState<readonly Starting[]>([]);
  const onBegun = ({ agent }: Begun) => { if (agent) setStarting((all) => [agent, ...all]); };
  const box = <Box port={port} shape={shape} onBegun={onBegun} />;
  const work = port.agents ? <Work reads={port.agents} who={port.who} doors={port.doors} starting={starting} shape={shape} /> : null;
  return (
    <div className="hm" data-shape={shape} data-testid="home">
      <div className="hm-in">
        {before}
        {shape === 'desk' && port.agents ? (
          <><Stage reads={port.agents} doors={port.doors} starting={starting} needs={<NeedsYou doors={port.doors} />} box={box} chat={chat} />{work}</>
        ) : <><NeedsYou doors={port.doors} />{shape === 'phone' ? <>{port.agents ? <PocketOffice reads={port.agents} doors={port.doors} starting={starting} /> : null}{work}{box}</> : <>{box}{work}</>}</>}
      </div>
    </div>
  );
}
