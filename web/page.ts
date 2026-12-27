import './page.css';
import { addressIn, SANDBOX } from './framed.ts';

const address = addressIn(location.hash);
if (address !== null) {
  const frame = document.createElement('iframe');
  document.title = decodeURIComponent(address.split('/').at(-1) ?? '') || document.title;
  frame.title = document.title;
  frame.setAttribute('sandbox', SANDBOX);
  frame.src = address;
  document.body.append(frame);
}
