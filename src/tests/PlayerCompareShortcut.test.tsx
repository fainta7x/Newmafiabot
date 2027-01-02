/** @vitest-environment jsdom */
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import PlayerCompareShortcut from '../components/player/PlayerCompareShortcut.tsx';
import {comparisonScope,rememberPlayerComparison,readPlayerComparison,clearPlayerComparison} from '../lib/playerComparisonIntent.ts';
afterEach(()=>{cleanup();sessionStorage.clear();vi.useRealTimers();});
it('requires a common period for personal last ten and retains the format',()=>{
 const onOpen=vi.fn();render(<PlayerCompareShortcut filters={{period:'recent10',format:'RATING',format_label:'Рейтинговые',seasons:[{key:'period:autumn',label:'Осень'}]}} onOpen={onOpen}/>);
 fireEvent.click(screen.getByRole('button',{name:'Сравнить с другими игроками ›'}));expect(onOpen).not.toHaveBeenCalled();expect(screen.getByText('Последние 10 игр у каждого свои. Для сравнения выберите общий период.')).toBeDefined();
 fireEvent.click(screen.getByRole('button',{name:'Осень'}));expect(onOpen).toHaveBeenCalledWith({period:'period:autumn',format:'RATING'});
});
it('maps a uniquely verified season label to its actual key; ambiguous or absent scope must be chosen',()=>{
 expect(comparisonScope({period:'season',period_label:'Осень',format:'CASUAL',seasons:[{key:'period:a',label:'Осень'}]})).toEqual({period:'period:a',format:'CASUAL'});
 expect(comparisonScope({period:'season',period_label:'Осень',format:'all',seasons:[{key:'period:a',label:'Осень'},{key:'period:b',label:'Осень'}]})).toBeNull();
 expect(comparisonScope({period:'season',period_label:'Осень',format:'all',seasons:[]})).toBeNull();
});
it('accepts a known exact period and scopes a short-lived navigation intent to its owner',()=>{
 const onOpen=vi.fn();render(<PlayerCompareShortcut filters={{period:'period:a',format:'all'}} onOpen={onOpen}/>);fireEvent.click(screen.getByRole('button',{name:'Сравнить с другими игроками ›'}));expect(onOpen).toHaveBeenCalledWith({period:'period:a',format:'all'});
 vi.useFakeTimers();rememberPlayerComparison('a',{period:'period:a',format:'all'});expect(readPlayerComparison('b')).toBeNull();expect(readPlayerComparison('a')).toEqual({period:'period:a',format:'all'});
 clearPlayerComparison('a');expect(readPlayerComparison('a')).toBeNull();rememberPlayerComparison('a',{period:'all',format:'all'});vi.advanceTimersByTime(60001);expect(readPlayerComparison('a')).toBeNull();
});
