use super::{error, Result};

#[derive(Default)]
pub(super) struct Tree {
    pub revision: u64,
    data: Vec<u8>,
}
impl Tree {
    pub fn update(&mut self, body: &[u8]) -> Result<String> {
        if body.starts_with(b"<") {
            return Ok(String::from_utf8_lossy(body).into_owned());
        }
        let end = body
            .iter()
            .take(80)
            .position(|b| *b == b'\n')
            .ok_or_else(|| error("invalid tree header"))?;
        let header = std::str::from_utf8(&body[..end]).map_err(|_| error("invalid tree header"))?;
        let mut fields = header.split(' ');
        if fields.next() != Some("tree") {
            return Err(error("invalid tree header"));
        }
        let mut number = || {
            fields
                .next()
                .filter(|s| s.bytes().all(|b| b.is_ascii_digit()))
                .and_then(|s| s.parse::<u64>().ok())
                .ok_or_else(|| error("invalid tree header"))
        };
        let revision = number()?;
        let prefix = number()?;
        let suffix = number()?;
        if fields.next().is_some() {
            return Err(error("invalid tree header"));
        }
        let middle = &body[end + 1..];
        let retained = prefix
            .checked_add(suffix)
            .ok_or_else(|| error("invalid tree delta"))?;
        if !(1..=9_007_199_254_740_991).contains(&revision)
            || retained > self.data.len() as u64
            || retained + middle.len() as u64 > 64 * 1024 * 1024
            || (retained != 0 && revision != self.revision + 1)
        {
            return Err(error("invalid tree delta"));
        }
        // Prefix and suffix may split a UTF-8 character. Decode only after reassembly.
        let data = [
            &self.data[..prefix as usize],
            middle,
            &self.data[self.data.len() - suffix as usize..],
        ]
        .concat();
        let xml = String::from_utf8_lossy(&data).into_owned();
        if !xml.contains("<hierarchy") || !xml.ends_with("</hierarchy>") {
            return Err(error("invalid snapshot XML"));
        }
        *self = if data.len() <= 4194304 {
            Self { revision, data }
        } else {
            Self::default()
        };
        Ok(xml)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn splice_unicode_and_reset() {
        let mut tree = Tree::default();
        let before = "<hierarchy>東</hierarchy>";
        let after = "<hierarchy>村</hierarchy>";
        assert_eq!(
            tree.update(format!("tree 1 0 0\n{before}").as_bytes())
                .unwrap(),
            before
        );
        let frame = [
            b"tree 2 12 12\n".as_slice(),
            &after.as_bytes()[12..after.len() - 12],
        ]
        .concat();
        assert_eq!(tree.update(&frame).unwrap(), after);
        assert_eq!(
            tree.update(format!("tree 3 {} 0\n", after.len()).as_bytes())
                .unwrap(),
            after
        );
        assert_eq!(
            tree.update(b"tree 8 0 0\n<hierarchy></hierarchy>").unwrap(),
            "<hierarchy></hierarchy>"
        );
        assert_eq!(tree.update(before.as_bytes()).unwrap(), before);
    }
    #[test]
    fn invalid_delta_never_updates_baseline() {
        let mut tree = Tree::default();
        assert!(tree.update(b"tree 1 1 0\n").is_err());
        tree.update(b"tree 3 0 0\n<hierarchy></hierarchy>").unwrap();
        for h in [
            "tree 9 3 0",
            "tree 4 20 20",
            "tree 3 -1 1",
            "bad",
            "tree 4 18446744073709551615 2",
            "tree 0 0 0",
            "tree 4 0 0",
        ] {
            assert!(tree.update(format!("{h}\n").as_bytes()).is_err());
            assert_eq!(tree.revision, 3);
        }
    }
}
