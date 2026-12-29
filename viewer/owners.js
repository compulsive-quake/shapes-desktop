// One user on their own computer: every project is theirs.
export const initOwners = () => {};
export const ownerOf = () => null;
export const isAdmin = () => true;
export const setOwner = () => {};
export const canEdit = () => true;
export const ownerInfo = () => ({ name: 'you', mine: true, canEdit: true });
export const ownedBy = () => [];
export const MAX_PROJECTS = Infinity, MAX_MB = Infinity;
export const refuse = () => null;
export const privateInside = () => false;
