import { renderToString } from 'react-dom/server';
import Home from '../pages/index';
import Mint from '../pages/mint';
import Event from '../pages/special-mint-event';

export const pages = {
  index: renderToString(<Home />),
  mint: renderToString(<Mint />),
  'special-mint-event': renderToString(<Event />),
};
