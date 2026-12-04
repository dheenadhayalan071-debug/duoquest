import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { Button } from './ui';
import { ChoiceInput } from '@/features/games/inputs';
import type { RoundSpec } from '@duoquest/game-schema';

describe('Button', () => {
  it('disables and shows a spinner while loading (no duplicate submits)', () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Lock in</Button>);
    const button = screen.getByRole('button', { name: /lock in/i });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('ChoiceInput', () => {
  const round: RoundSpec = {
    id: 'r1', type: 'binary_choice', prompt: 'Pick',
    options: [{ id: 'a', label: 'Explore a new city' }, { id: 'b', label: 'Relax by the sea' }],
  };

  it('exposes accessible radios and reports selection', () => {
    const onChange = vi.fn();
    render(<ChoiceInput round={round} draft={null} onChange={onChange} />);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('radio', { name: /relax by the sea/i }));
    expect(onChange).toHaveBeenCalledWith({ choiceId: 'b' });
  });

  it('marks the current draft as checked', () => {
    render(<ChoiceInput round={round} draft={{ choiceId: 'a' }} onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: /explore a new city/i })).toHaveAttribute('aria-checked', 'true');
  });
});
