import { createContext, useContext } from 'react';

/** Changer d'écran depuis n'importe quel composant (menu d'un titre, lecteur…), sans faire passer la fonction partout. */
export const NavContext = createContext<(path: string) => void>((path) => {
  location.hash = path;
});
export const useGo = () => useContext(NavContext);
