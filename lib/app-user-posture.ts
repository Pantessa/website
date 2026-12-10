// WHO IS LOOKING, BEFORE FIRST PAINT (2026-12-10, Nate on /x: "add the search,
// sign in bar we have on logout mode on home … when logged in, show them like
// they are logged in on markets with full search on top and watchlist and
// things on right"). A page that rides components/app-frame/MarketsFrame has
// two looks: a guest gets the home's top bar (eyebrow, one search field,
// Sign in) over a full-width page; someone in the app gets the markets
// layout (the search bar over the page, the watchlist rail on the right).
//
// The answer is `data-app-user` on <html>, set by an inline script before a
// pixel is drawn, from what this browser remembers: a wallet connected here
// (lib/app-entry walletRemembered) or a signed-in session the home saw last
// (lib/home-mode HOME_USER_KEY). The session itself is an httpOnly cookie and
// arrives a round trip later; components/app-frame/AppUserSync puts the real
// answer on the page then (lib/session `signedOut`), and remembers it.
//
// CSS reads `:root[data-app-user] …`. Server HTML and a browser with no
// storage are a guest.

import { HOME_USER_KEY, HOME_USER_MARK } from '@/lib/home-mode'

export const APP_USER_ATTR = 'data-app-user'

export const APP_USER_BOOTSTRAP = `(function(){try{
var d=document.documentElement,L=localStorage,w=false;
try{var c=JSON.parse(L.getItem('wagmi.recentConnectorId')||'null');w=typeof c==='string'&&!!c&&L.getItem('wagmi.'+c+'.disconnected')!=='true'}catch(e){}
if(w||L.getItem('${HOME_USER_KEY}')==='${HOME_USER_MARK}')d.setAttribute('${APP_USER_ATTR}','');
}catch(e){}})()`
