//! Divide the native cache pool without changing source/decoder ownership.
#[derive(Clone, Copy, Debug)]
pub(super) struct Demand {
    pub minimum_mib: usize,
    pub maximum_mib: usize,
    pub pool_mib: usize,
}

pub(super) fn allocate(demands: [Option<Demand>; 4]) -> [usize; 4] {
    // A loaded source keeps its captured settings until it reloads. A smaller
    // newly loaded source cannot enlarge its own ceiling by borrowing from it.
    let pool = demands.iter().flatten().map(|d| d.pool_mib).max().unwrap_or(0);
    let mut shares = demands.map(|d| d.map_or(0, |d| d.minimum_mib));
    let mut free = pool.saturating_sub(shares.iter().sum());
    while free > 0 {
        let eligible: Vec<_> = (0..4).filter(|&i| demands[i].is_some_and(|d| shares[i] < d.maximum_mib)).collect();
        if eligible.is_empty() { break; }
        let portion = (free / eligible.len()).max(1);
        for i in eligible {
            let additional = portion.min(free).min(demands[i].unwrap().maximum_mib - shares[i]);
            shares[i] += additional; free -= additional;
        }
    }
    shares
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_to_four_sources_share_unused_history_and_release_restores_it() {
        let demand = Demand { minimum_mib: 768, maximum_mib: 3072, pool_mib: 3072 };
        for count in 1..=4 {
            let demands = std::array::from_fn(|i| (i < count).then_some(demand));
            let shares = allocate(demands);
            assert_eq!(shares.iter().sum::<usize>(), 3072);
            assert!(shares[..count].iter().all(|&share| share >= 768));
            assert!(shares[..count].iter().max().unwrap() - shares[..count].iter().min().unwrap() <= 1);
        }
        assert_eq!(allocate([Some(demand), None, None, None]), [3072, 0, 0, 0]);
        assert_eq!(allocate([None, None, None, None]), [0; 4]);
    }
    #[test]
    fn inactive_positions_and_mixed_settings_keep_their_caps() {
        let large = Demand { minimum_mib: 3072, maximum_mib: 12288, pool_mib: 12288 };
        let small = Demand { minimum_mib: 96, maximum_mib: 384, pool_mib: 384 };
        let uncached = Demand { maximum_mib: 96, ..small };
        let shares = allocate([Some(large), Some(small), None, Some(uncached)]);
        assert_eq!(shares[1], 384); assert_eq!(shares[3], 96);
        assert_eq!(shares.iter().sum::<usize>(), 12288);
        assert_eq!(allocate([None, Some(small), None, None]), [0, 384, 0, 0]);
    }
}
