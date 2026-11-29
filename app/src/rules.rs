//! Teeko on a 5×5 board: each side places four pieces, then slides one to a
//! free neighbor each turn. Four in a line or a small square wins.
//!
//! Boards travel as `{a, b, m}`: bitsets of Blue's and Red's pieces, and the
//! moves so far, each `[position]` for a drop or `[from, to]` for a slide.

use alloc::vec;
use alloc::vec::Vec;

use flower_sdk::FlowerType;

pub const SLOTS: u8 = 25;
pub const PIECES: usize = 4;

/// Neighbors of each position, as bitsets (orthogonal and diagonal).
const NEIGHBORS: [u32; SLOTS as usize] = [
    98, 229, 458, 916, 776, 3139, 7335, 14670, 29340, 24856, 100448, 234720, 469440, 938880,
    795392, 3214336, 7511040, 15022080, 30044160, 25452544, 2195456, 5472256, 10944512, 21889024,
    9175040,
];

const WINNING: [u32; 44] = [
    99, 198, 396, 792, 3168, 6336, 12672, 25344, 101376, 202752, 405504, 811008, 3244032, 6488064,
    12976128, 25952256, 15, 30, 480, 960, 15360, 30720, 491520, 983040, 15728640, 31457280, 33825,
    67650, 135300, 270600, 541200, 1082400, 2164800, 4329600, 8659200, 17318400, 266305, 532610,
    8521760, 17043520, 34952, 69904, 1118464, 2236928,
];

#[derive(FlowerType, Clone, Debug, Default, PartialEq)]
pub struct Board {
    pub a: u32,
    pub b: u32,
    pub m: Vec<Vec<u8>>,
}

fn bit(position: u8) -> u32 {
    1 << position
}

impl Board {
    pub fn winner(&self) -> Option<usize> {
        if WINNING.contains(&self.a) {
            Some(0)
        } else if WINNING.contains(&self.b) {
            Some(1)
        } else {
            None
        }
    }

    /// Whose move it is: 0 for Blue, 1 for Red.
    pub fn turn(&self) -> usize {
        self.m.len() % 2
    }

    fn sides(&mut self) -> (&mut u32, u32) {
        if self.turn() == 0 {
            (&mut self.a, self.b)
        } else {
            (&mut self.b, self.a)
        }
    }

    /// Drop a piece on a free position, while pieces remain to place.
    pub fn place(&self, position: u8) -> Option<Board> {
        if self.winner().is_some() || self.m.len() >= 2 * PIECES || position >= SLOTS {
            return None;
        }
        if (self.a | self.b) & bit(position) != 0 {
            return None;
        }
        let mut next = self.clone();
        *next.sides().0 |= bit(position);
        next.m.push(vec![position]);
        Some(next)
    }

    /// Slide one of the mover's pieces to a free neighbor, once all are placed.
    pub fn slide(&self, from: u8, to: u8) -> Option<Board> {
        if self.winner().is_some() || self.m.len() < 2 * PIECES || from >= SLOTS || to >= SLOTS {
            return None;
        }
        let mut next = self.clone();
        let (ours, theirs) = next.sides();
        if *ours & bit(from) == 0
            || (*ours | theirs) & bit(to) != 0
            || NEIGHBORS[usize::from(from)] & bit(to) == 0
        {
            return None;
        }
        *ours = (*ours & !bit(from)) | bit(to);
        next.m.push(vec![from, to]);
        Some(next)
    }

    /// Take back the last move.
    pub fn undo(&self) -> Option<Board> {
        let mut next = self.clone();
        let last = next.m.pop()?;
        let ours = if next.turn() == 0 {
            &mut next.a
        } else {
            &mut next.b
        };
        match last.as_slice() {
            [position] => *ours &= !bit(*position),
            [from, to] => *ours = (*ours & !bit(*to)) | bit(*from),
            _ => return None,
        }
        Some(next)
    }

    /// Whether the moves replay to this board from scratch.
    pub fn is_consistent(&self) -> bool {
        let mut board = Board::default();
        for action in &self.m {
            let next = match action.as_slice() {
                [position] => board.place(*position),
                [from, to] => board.slide(*from, *to),
                _ => None,
            };
            match next {
                Some(next) => board = next,
                None => return false,
            }
        }
        board == *self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn neighbors_are_symmetric_and_adjacent() {
        for from in 0..SLOTS {
            for to in 0..SLOTS {
                let near = NEIGHBORS[usize::from(from)] & bit(to) != 0;
                assert_eq!(near, NEIGHBORS[usize::from(to)] & bit(from) != 0);
                let (dx, dy) = (
                    (i16::from(from % 5) - i16::from(to % 5)).abs(),
                    (i16::from(from / 5) - i16::from(to / 5)).abs(),
                );
                assert_eq!(near, from != to && dx <= 1 && dy <= 1, "{from} {to}");
            }
        }
    }

    #[test]
    fn plays_and_undoes() {
        let mut board = Board::default();
        for position in [6, 7, 12, 13, 18, 8] {
            board = board.place(position).unwrap();
        }
        assert!(board.place(6).is_none(), "occupied");
        board = board.place(0).unwrap();
        assert_eq!(board.winner(), Some(0));
        assert!(board.place(1).is_none(), "game over");
        assert!(board.is_consistent());
        let undone = board.undo().unwrap();
        assert_eq!(undone.winner(), None);
        assert_eq!(undone.m.len(), 6);
        assert!(undone.is_consistent());
    }

    #[test]
    fn slides_to_free_neighbors_only() {
        let mut board = Board::default();
        for position in [0, 24, 1, 23, 10, 22, 20, 14] {
            board = board.place(position).unwrap();
        }
        assert!(board.place(5).is_none(), "all placed");
        assert!(board.slide(0, 2).is_none(), "not a neighbor");
        assert!(board.slide(0, 1).is_none(), "occupied");
        assert!(board.slide(24, 19).is_none(), "not ours");
        let slid = board.slide(0, 5).unwrap();
        assert_eq!(slid.undo().unwrap(), board);
        assert!(slid.is_consistent());
    }
}
