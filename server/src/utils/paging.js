// Where a page sits in a list of `total` items, `limit` at a time. A page past
// the end (an old link, or the last item on it was just deleted) becomes the
// last one there is, so nobody lands on an empty page of a list that isn't.
// Send `page` and `pages` back: `page` is the one served, not the one asked for.
export function paging(total, page, limit) {
    const pages = Math.max(1, Math.ceil(total / limit));
    const served = Math.min(page, pages);
    return { page: served, pages, skip: (served - 1) * limit };
}
