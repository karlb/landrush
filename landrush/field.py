import numpy as np
from random import randint, choice
from itertools import chain, product

offsets = {
    "top": (0, -1),
    "right": (1, 0),
    "bottom": (0, 1),
    "left": (-1, 0),
}


class Field:
    def __init__(self, board, index):
        self.board = board
        self.index = index
        self.land = None
        self.neighbors = []

    def __repr__(self):
        return "%d/%d" % self.index

    def to_json(self):
        return dict(land=self.land.id)

    def classes(self):
        ret_vals = []

        # borders
        for name, off in offsets.items():
            other_index = (self.index[0] + off[0], self.index[1] + off[1])
            # border at edge of board
            if other_index not in self.board.all_indexes:
                ret_vals.append(name + "_border")
                continue
            # border between lands
            other_field = self.board.fields[other_index]
            if other_field.land != self.land:
                ret_vals.append(name + "_border")

        # land class
        ret_vals.append(self.land.id)
        ret_vals.append("free-land-%d" % self.land.color)

        # background color
        if self.land.owner:
            ret_vals.append("background-p%d" % self.land.owner.player_number)

        return " ".join(ret_vals)


class Land:
    def __init__(self, board, fields):
        self.color = randint(1, 5)
        self.fields = []
        self.board = board
        self.neighbors = []
        self.neighbor_fields = []
        for f in fields:
            self.add_field(f)
        self.id = "land-%d-%d" % sorted(self.fields)[0].index
        self.owner = None

    def __repr__(self):
        return repr(self.fields)

    def to_json(self):
        d = dict(
            id=self.id,
            color=self.color,
        )
        if self.owner:
            d["owner"] = self.owner.id
        if hasattr(self, "price"):
            d["price"] = self.price
        return d

    def add_field(self, field):
        self.fields.append(field)
        if field.land:
            field.land.fields.remove(field)
        field.land = self

    def add_land(self, land):
        for field in list(land.fields):
            self.add_field(field)
        self.board.lands.remove(land)

    @property
    def distance_to_edge(self):
        """Minimum distance to the edge of the map"""
        dim_dist = []
        for dim in [0, 1]:
            min_idx = min(f.index[dim] for f in self.fields)
            max_idx = max(f.index[dim] for f in self.fields)
            dim_dist.append(min(min_idx, self.board.size[dim] - max_idx - 1))
        return min(dim_dist)

    @property
    def distance_to_center(self):
        """Minimum distance to the center of the map"""
        return min(
            sum(abs(f.index[dim] - self.board.size[dim] / 2.0 + 0.5) for dim in [0, 1])
            for f in self.fields
        )

    @property
    def bbox(self):
        """Bounding box of the land's fields, as (x, y, width, height)."""
        xs = [f.index[0] for f in self.fields]
        ys = [f.index[1] for f in self.fields]
        return min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1

    @property
    def label_rect(self):
        """Largest axis-aligned rectangle of fields fully inside the land, as
        (x, y, width, height). Board overlays (auction chips, the sold price) are
        placed here so they sit in the land's body — the long arm of an L, say —
        rather than in a concave notch where they'd spill onto neighbours."""
        cells = {f.index for f in self.fields}
        xs = [i[0] for i in cells]
        ys = [i[1] for i in cells]
        minx, maxx, miny, maxy = min(xs), max(xs), min(ys), max(ys)
        width = maxx - minx + 1
        heights = [0] * width
        best, best_area = (minx, miny, 1, 1), 0
        for y in range(miny, maxy + 1):
            for x in range(width):
                heights[x] = heights[x] + 1 if (minx + x, y) in cells else 0
            for left in range(width):
                min_h = heights[left]
                for right in range(left, width):
                    min_h = min(min_h, heights[right])
                    if min_h == 0:
                        break
                    area = min_h * (right - left + 1)
                    if area > best_area:
                        best_area = area
                        best = (minx + left, y - min_h + 1, right - left + 1, min_h)
        return best


class Board:
    def __init__(self, size=(10, 10), joins=20):
        self.size = size
        self.all_indexes = set(product(range(self.size[0]), range(self.size[1])))
        self.fields = np.array(
            [[Field(self, (x, y)) for y in range(size[1])] for x in range(size[0])]
        )

        for field in self:
            Land(self, [field])

        self.calc_neighbors()

        for i in range(joins):
            land = choice(list(self.lands))
            joined_land = choice(list(land.neighbors))
            land.add_land(joined_land)
            self.calc_neighbors()

    def __iter__(self):
        return chain(*self.fields)

    def to_json(self):
        return dict(
            fields=self.fields,
            lands=self.lands,
        )

    def calc_neighbors(self):
        # fields
        for index in self.all_indexes:
            possible_indexes = (
                set((index[0] + o[0], index[1] + o[1]) for o in offsets.values())
                & self.all_indexes
            )
            neighbors = []
            for p in possible_indexes:
                neighbors.append(self.fields[p])
            assert neighbors
            self.fields[index].neighbors = neighbors

        # lands
        self.lands = set(f.land for f in self)
        for land in self.lands:
            land.neighbor_fields = set(
                chain.from_iterable(f.neighbors for f in land.fields)
            )
            land.neighbors = set(f.land for f in land.neighbor_fields)
            assert land.neighbors

    @property
    def rows(self):
        return self.fields.transpose()


# b = Board((3,2))
# b.show()
