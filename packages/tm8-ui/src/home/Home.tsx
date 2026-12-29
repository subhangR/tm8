/**
 * HOME: what needs you, what you want done, and who is on what. One page for the
 * phone and the desktop. The shells differ in what stands around it and in where
 * a press leads (`port.ts`), and the page in the order it stands in: on a phone
 * the box is at the bottom, under the thumb.
 */
import { useState, type ReactNode } from 'react';
import { NeedsYou } from './Ask';
import { Box } from './Box';
import type { Begun, HomePort } from './port';
import { Work, type Starting } from './Work';
import './home.css';

export interface HomeProps {
  shape: 'desk' | 'phone';
  port: HomePort;
  /** What the shell has to say first: tabs that can come back, a filter that hides all of them. */
  before?: ReactNode;
}

export function Home({ shape, port, before }: HomeProps) {
  const [starting, setStarting] = useState<readonly Starting[]>([]);
  const onBegun = ({ agent }: Begun) => { if (agent) setStarting((all) => [agent, ...all]); };
  const box = <Box port={port} shape={shape} onBegun={onBegun} />;
  const work = port.agents ? <Work reads={port.agents} who={port.who} doors={port.doors} starting={starting} shape={shape} /> : null;
  return (
    <div className="hm" data-shape={shape} data-testid="home">
      <div className="hm-in">
        {before}
        <NeedsYou doors={port.doors} />
        {shape === 'phone' ? <>{work}{box}</> : <>{box}{work}</>}
      </div>
    </div>
  );
}
